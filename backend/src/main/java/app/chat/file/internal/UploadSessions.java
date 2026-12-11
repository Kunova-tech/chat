package app.chat.file.internal;

import app.chat.file.FileStorage;
import app.chat.file.internal.UploadSessionRepository.SessionRow;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * 分片上传：大文件切成一块一块传，每块一个请求。正式环境前面的 Traefik 要求 60 秒内收完一个请求，
 * 一个请求传整个大文件网慢时一定失败；分成小块就没有这个问题，断了也能从断的地方接着传。
 *
 * <p>流程：开始（说文件名和大小）→ 按顺序一块一块 PUT（带 offset，必须等于已经收到的字节数）→
 * 传完后把 id 交给「发到会话」或「传到网盘」的接口，由它们查权限、认类型、存起来（{@link #completed}）。
 * 传到一半的内容在文件目录的 .uploads/&lt;id&gt; 里，和正式文件在同一块盘上，传完直接改名。
 * 只有开始的人能继续传、查进度、拿走；别人一律 404。日志不记文件名（ADR-0011）。
 */
@Service
class UploadSessions {

    private static final Logger log = LoggerFactory.getLogger(UploadSessions.class);

    /** 单个文件最大 2 GB（和 AttachmentService.MAX_BYTES 一样） */
    static final long MAX_BYTES = AttachmentService.MAX_BYTES;
    /** 一块最大 16 MB。网页从 4 MB 开始，网快就加大、慢就减小，保证每块都在几十秒内传完 */
    static final int MAX_CHUNK = 16 * 1024 * 1024;
    /** 每人同时最多几个没传完的（一条消息最多 10 个附件，网盘一次传一批） */
    static final int OPEN_PER_USER = 20;
    /** 每人每小时最多开始几个 */
    static final int STARTS_PER_HOUR = 200;
    /** 多久没动静算放弃了：连同内容一起删 */
    static final Duration IDLE_FOR = Duration.ofHours(24);

    record Status(UUID id, long size, long received) {
    }

    private final UploadSessionRepository sessions;
    private final RateLimiter limiter;
    private final Path dir;
    /** 同一个上传的几个请求一个一个来（同一时间只有一个在写） */
    private final Map<UUID, Object> locks = new ConcurrentHashMap<>();

    UploadSessions(UploadSessionRepository sessions, RateLimiter limiter,
                   @Value("${chat.files.root}") Path root) throws IOException {
        this.sessions = sessions;
        this.limiter = limiter;
        this.dir = root.toAbsolutePath().normalize().resolve(".uploads");
        Files.createDirectories(dir);
    }

    /** 开始一个上传。大小 1 字节到 2 GB，不然 413 file_too_large / 400 file_empty */
    Status start(UUID userId, String fileName, long size) {
        if (size <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "file_empty", "The file is empty");
        }
        if (size > MAX_BYTES) {
            throw tooLarge();
        }
        long wait = limiter.acquire("upload-start:" + userId, STARTS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        if (sessions.countOpen(userId) >= OPEN_PER_USER) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "too_many_uploads",
                "Too many unfinished uploads, finish or cancel some first");
        }
        var id = UUID.randomUUID();
        sessions.insert(id, userId, AttachmentService.cleanName(fileName), size);
        log.info("upload.started id={} size={}", id, size);
        return new Status(id, size, 0);
    }

    Status status(UUID id, UUID userId) {
        var row = own(id, userId);
        return new Status(id, row.size(), row.received());
    }

    /**
     * 收下一块：offset 必须等于已经收到的字节数（不然 409 upload_offset，网页查一下进度再接着传），
     * 一块不能超过 {@link #MAX_CHUNK}，加起来不能超过开始时说的大小（413 chunk_too_large）。
     * 这一块没收完（网断了）就当没收到，下次从原来的地方再传
     */
    Status write(UUID id, UUID userId, long offset, long declaredLength, InputStream body) {
        synchronized (lock(id)) {
            var row = own(id, userId);
            if (offset != row.received()) {
                // 读完再回 409：不读完 Tomcat 会直接断开连接，网页只看到「网络错误」而不是 409
                if (declaredLength >= 0 && declaredLength <= MAX_CHUNK) {
                    try {
                        body.transferTo(java.io.OutputStream.nullOutputStream());
                    } catch (IOException e) {
                        // 连接已经断了，反正对方收不到
                    }
                }
                throw new ApiException(HttpStatus.CONFLICT, "upload_offset",
                    "This part does not continue where the upload is");
            }
            long room = Math.min(MAX_CHUNK, row.size() - row.received());
            if (declaredLength > room) {
                // 请求头里说的长度就已经太长：不用读了
                throw chunkTooLarge();
            }
            var part = partOf(id);
            long written;
            try (var channel = FileChannel.open(part, StandardOpenOption.CREATE, StandardOpenOption.WRITE)) {
                // 上次没写完的半块不要了
                channel.truncate(row.received());
                channel.position(row.received());
                written = copy(body, channel, room);
            } catch (IOException | RuntimeException e) {
                truncateQuietly(part, row.received());
                if (e instanceof IOException io) {
                    throw new UncheckedIOException(io);
                }
                throw (RuntimeException) e;
            }
            if (written == 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "file_empty", "The part is empty");
            }
            if (!sessions.advance(id, row.received(), row.received() + written)) {
                // 别的请求（部署时另一台后端）同时改了：这块不算
                truncateQuietly(part, row.received());
                throw new ApiException(HttpStatus.CONFLICT, "upload_offset",
                    "This part does not continue where the upload is");
            }
            return new Status(id, row.size(), row.received() + written);
        }
    }

    /** 不传了：删掉记录和收到的内容 */
    void cancel(UUID id, UUID userId) {
        synchronized (lock(id)) {
            own(id, userId);
            sessions.delete(id);
            deleteQuietly(partOf(id));
        }
        locks.remove(id);
    }

    /**
     * 传完的上传，交给附件或网盘去存：存好以后（{@link Incoming#storeInto}）这个上传就没了。
     * 还没传完 409 upload_incomplete；不是自己的或者不存在 404 upload_not_found
     */
    Incoming completed(UUID id, UUID userId) {
        var row = own(id, userId);
        if (row.received() != row.size()) {
            throw incomplete();
        }
        var part = partOf(id);
        return new Incoming() {
            @Override
            public String originalName() {
                return row.fileName();
            }

            @Override
            public long size() {
                return row.size();
            }

            @Override
            public long storeInto(FileStorage storage, String key, long maxBytes) throws IOException {
                synchronized (lock(id)) {
                    if (!Files.exists(part) || Files.size(part) != row.size()) {
                        // 同时拿了两次，或者内容丢了
                        throw incomplete();
                    }
                    long size = storage.storeFile(key, part, maxBytes);
                    sessions.delete(id);
                    locks.remove(id);
                    log.info("upload.completed id={} size={}", id, size);
                    return size;
                }
            }
        };
    }

    /** 删掉 24 小时没动静的上传；再删掉 .uploads 里没有记录的旧内容（账号删了、记录跟着没了的） */
    int cleanup() {
        var idle = sessions.deleteIdleBefore(Instant.now().minus(IDLE_FOR));
        idle.forEach(id -> {
            deleteQuietly(partOf(id));
            locks.remove(id);
        });
        var orphans = new HashMap<UUID, Path>();
        var cutoff = Instant.now().minus(IDLE_FOR.multipliedBy(2));
        try (DirectoryStream<Path> files = Files.newDirectoryStream(dir)) {
            for (var file : files) {
                try {
                    if (Files.getLastModifiedTime(file).toInstant().isBefore(cutoff)) {
                        orphans.put(UUID.fromString(file.getFileName().toString()), file);
                    }
                } catch (IllegalArgumentException e) {
                    // 不是我们放的文件名，不动
                }
            }
        } catch (IOException e) {
            log.warn("upload.cleanup_failed");
        }
        var kept = sessions.existing(new ArrayList<>(orphans.keySet()));
        List<Path> gone = orphans.entrySet().stream().filter(e -> !kept.contains(e.getKey())).map(Map.Entry::getValue)
            .toList();
        gone.forEach(UploadSessions::deleteQuietly);
        return idle.size() + gone.size();
    }

    // ---- 内部 ----

    private SessionRow own(UUID id, UUID userId) {
        return sessions.find(id).filter(r -> r.userId().equals(userId)).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "upload_not_found", "Upload not found"));
    }

    private Object lock(UUID id) {
        return locks.computeIfAbsent(id, k -> new Object());
    }

    private Path partOf(UUID id) {
        return dir.resolve(id.toString());
    }

    /** 把 in 写进 channel，最多 limit 字节；多了抛 413 chunk_too_large */
    private static long copy(InputStream in, FileChannel channel, long limit) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        int n;
        while ((n = in.read(buffer)) != -1) {
            total += n;
            if (total > limit) {
                throw chunkTooLarge();
            }
            var bytes = ByteBuffer.wrap(buffer, 0, n);
            while (bytes.hasRemaining()) {
                channel.write(bytes);
            }
        }
        return total;
    }

    private static void truncateQuietly(Path part, long size) {
        try (var channel = FileChannel.open(part, StandardOpenOption.WRITE)) {
            channel.truncate(size);
        } catch (IOException | RuntimeException e) {
            log.warn("upload.truncate_failed");
        }
    }

    private static void deleteQuietly(Path part) {
        try {
            Files.deleteIfExists(part);
        } catch (IOException e) {
            log.warn("upload.delete_failed");
        }
    }

    private static ApiException chunkTooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "chunk_too_large",
            "The part is too big or goes past the end of the file");
    }

    private static ApiException incomplete() {
        return new ApiException(HttpStatus.CONFLICT, "upload_incomplete", "The upload is not finished");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "Files can be at most 2 GB");
    }
}
