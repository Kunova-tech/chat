package app.chat.file.internal;

import app.chat.file.FileStorage;
import app.chat.file.internal.AttachmentRepository.PendingPlay;
import jakarta.annotation.PreDestroy;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 视频的播放版：聊天附件和网盘文件存的都是原片（下载拿到的就是它），这里在后台用 ffmpeg 转一份 1080p 的 H.264 MP4，
 * 页面里播放这份（/api/files/{id}/play、/api/drive/items/{id}/play），手机流量省很多。像 Teams 那样：看的是压缩版，下载是原片。
 *
 * <p>和别的服务共用一台服务器，转码很吃 CPU：一次只转一个，ffmpeg 只用几个线程、优先级调低（nice）。
 * 排队记在数据库里（attachments、drive_items 的 play_state），重启、部署后接着转。本来就不超过 1080p、码率也不高的 H.264 视频不转，直接播原片；
 * 别的编码（iPhone 的 HEVC、webm）就算不大也转，有的浏览器放不了。没装 ffmpeg（本机开发常见）就都不转。
 * 不用转、但目录（moov）在文件最后的 MP4（手机录屏、相机拍的常见）：画面声音原样搬，只把目录挪到最前面，
 * 不然 iPhone 要先去文件末尾找目录，点开很久才出画面。
 * 日志不记文件名（ADR-0011）。
 */
@Component
class VideoPlays {

    private static final Logger log = LoggerFactory.getLogger(VideoPlays.class);

    // 2026-12-17 起是 1080p（以前 720p、2.5 Mbps，和网页上传前压缩 chat/videoCompress.ts 一样）
    /** 长边最多这么多像素（1080p） */
    static final int LONG_SIDE = 1920;
    /** 画面码率约 5 Mbps：1080p 的 H.264 画面还干净，一分钟约 38 MB */
    static final int VIDEO_BPS = 5_000_000;
    static final int AUDIO_BPS = 128_000;
    /** 帧率最多 30：60 帧、慢动作的降到 30 */
    static final int MAX_FPS = 30;
    /** 转完至少小两成才用（H.264 的原片）：省得更少不如播原片，画质还更好 */
    static final double MIN_SAVING = 0.2;
    /** 原来的码率要比目标高出这么多才算「码率高」 */
    private static final double BITRATE_MARGIN = 1.25;
    /** 量视频信息（ffmpeg -i）最多等多久 */
    private static final long PROBE_SECONDS = 60;

    private static final Pattern VIDEO_LINE = Pattern.compile("(?m)^\\s*Stream #\\d+:\\d+.*?: Video: ([a-z0-9_]+)(.*)$");
    private static final Pattern FRAME_SIZE = Pattern.compile(", (\\d{2,5})x(\\d{2,5})[ ,\\[]");
    private static final Pattern FPS = Pattern.compile(", ([0-9]+(?:\\.[0-9]+)?) fps");

    /** ffmpeg -i 读出来的：编码、画面宽高（没按旋转转过，只看长边）、时长、帧率 */
    record Probe(String videoCodec, int width, int height, Integer durationMs, double fps) {

        boolean h264() {
            return "h264".equals(videoCodec);
        }
    }

    /** 怎么转：要不要缩小、要不要降帧率 */
    record Plan(boolean scale, boolean slowDown) {
    }

    /** 哪种东西的视频：聊天附件（attachments，V57）、网盘文件（drive_items，V58） */
    enum Kind { ATTACHMENT, DRIVE }

    /** 一种东西的队：下一个、转好了、不用转 / 转不出来。finish 返回 false 是转的时候被删了、内容换了 */
    private interface Queue {
        Optional<PendingPlay> next();

        boolean finish(PendingPlay job, String key, long size);

        void end(PendingPlay job, String state);
    }

    private final AttachmentRepository attachments;
    private final DriveRepository drive;
    private final FileStorage storage;
    private final VideoPosters posters;
    private final String ffmpeg;
    private final int threads;
    private final Path work;
    /** 先转聊天里的（大家在等着看），再转网盘里的 */
    private final List<Queue> queues;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(
        Thread.ofPlatform().daemon().name("video-play").factory());
    private final AtomicBoolean scheduled = new AtomicBoolean();

    VideoPlays(AttachmentRepository attachments, DriveRepository drive, FileStorage storage, VideoPosters posters,
               @Value("${chat.video.ffmpeg:ffmpeg}") String ffmpeg,
               @Value("${chat.video.transcode-threads:4}") int threads,
               @Value("${chat.files.root}") Path root) throws IOException {
        this.attachments = attachments;
        this.drive = drive;
        this.storage = storage;
        this.posters = posters;
        this.ffmpeg = ffmpeg == null ? "" : ffmpeg.trim();
        this.threads = Math.max(1, threads);
        this.queues = List.of(
            new Queue() {
                @Override
                public Optional<PendingPlay> next() {
                    return attachments.nextPendingPlay();
                }

                @Override
                public boolean finish(PendingPlay job, String key, long size) {
                    return attachments.finishPlay(job.id(), key, size);
                }

                @Override
                public void end(PendingPlay job, String state) {
                    attachments.endPlay(job.id(), state);
                }
            },
            new Queue() {
                @Override
                public Optional<PendingPlay> next() {
                    return drive.nextPendingPlay();
                }

                @Override
                public boolean finish(PendingPlay job, String key, long size) {
                    return drive.finishPlay(job.id(), job.objectKey(), key, size);
                }

                @Override
                public void end(PendingPlay job, String state) {
                    drive.endPlay(job.id(), job.objectKey(), state);
                }
            });
        // 转出来的先写在这里，写完再放进存储；上次没转完（重启了）留下的删掉
        this.work = root.toAbsolutePath().normalize().resolve(".plays");
        Files.createDirectories(work);
        try (DirectoryStream<Path> leftovers = Files.newDirectoryStream(work)) {
            for (var file : leftovers) {
                Files.deleteIfExists(file);
            }
        }
    }

    /** 这台服务器能不能转（有没有 ffmpeg、文件是不是存在本机硬盘上） */
    boolean enabled() {
        return !ffmpeg.isEmpty() && posters.available();
    }

    /** 聊天附件排进队 */
    void queue(UUID attachmentId) {
        queue(Kind.ATTACHMENT, attachmentId);
    }

    /** 排进队：事务提交以后（有事务的话）开始转。不能转的不排，直接播原片 */
    void queue(Kind kind, UUID id) {
        if (!enabled()) {
            return;
        }
        if (kind == Kind.ATTACHMENT) {
            attachments.queuePlay(id);
        } else {
            drive.queuePlay(id);
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    wake();
                }
            });
        } else {
            wake();
        }
    }

    /** 重启、部署前没转完的，过一会儿接着转；平时队里有新的会马上叫醒，这里只是兜底 */
    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT5M")
    void resume() {
        if (enabled()) {
            wake();
        }
    }

    /** 叫醒转码的线程（已经叫过、还没开始的不再叫） */
    void wake() {
        if (scheduled.compareAndSet(false, true)) {
            worker.execute(() -> {
                scheduled.set(false);
                drain();
            });
        }
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    /** 一个接一个转，直到几个队里都没有了（每转完一个都先看聊天的队） */
    void drain() {
        while (!Thread.currentThread().isInterrupted()) {
            Queue queue = null;
            PendingPlay next = null;
            try {
                for (var q : queues) {
                    next = q.next().orElse(null);
                    if (next != null) {
                        queue = q;
                        break;
                    }
                }
            } catch (RuntimeException e) {
                log.warn("video.play_queue_failed reason={}", e.getClass().getSimpleName());
                return;
            }
            if (next == null) {
                return;
            }
            try {
                process(queue, next);
            } catch (InterruptedException e) {
                // 服务器在关：这个留在队里，下次启动接着转
                Thread.currentThread().interrupt();
                return;
            } catch (IOException | RuntimeException e) {
                log.info("video.play_failed id={} reason={}", next.id(), e.getClass().getSimpleName());
                try {
                    queue.end(next, "failed");
                } catch (RuntimeException again) {
                    // 数据库出问题了：别在同一个上面一直转圈，等下次叫醒
                    return;
                }
            }
        }
    }

    private void process(Queue queue, PendingPlay next) throws IOException, InterruptedException {
        var source = storage.localPath(next.objectKey());
        if (source == null || !Files.isRegularFile(source)) {
            queue.end(next, "skipped");
            return;
        }
        long began = System.currentTimeMillis();
        var probe = probe(source);
        var plan = probe == null ? null : plan(next.size(), probe);
        if (plan == null) {
            if (probe == null) {
                queue.end(next, "failed");
            } else {
                keepOriginal(queue, next, source, probe);
            }
            return;
        }
        var out = work.resolve(UUID.randomUUID() + ".mp4");
        try {
            var result = run(command(source, out, probe, plan), timeoutSeconds(probe.durationMs()), false);
            if (result == null || result.exit() != 0 || !Files.isRegularFile(out) || Files.size(out) == 0) {
                log.info("video.play_failed id={} exit={}", next.id(), result == null ? "timeout" : result.exit());
                queue.end(next, "failed");
                return;
            }
            long size = Files.size(out);
            // H.264 的原片：转完没小多少就不用，播原片（画质还更好）
            if (probe.h264() && size > next.size() * (1 - MIN_SAVING)) {
                keepOriginal(queue, next, source, probe);
                return;
            }
            save(queue, next, out, size, began);
        } finally {
            Files.deleteIfExists(out);
        }
    }

    /** 不重新编码。目录在文件最后的，搬一份目录在最前面的当播放版；本来就好的、搬不了的，直接播原片 */
    private void keepOriginal(Queue queue, PendingPlay next, Path source, Probe probe)
        throws IOException, InterruptedException {
        if (!probe.h264() || !indexAtEnd(source)) {
            queue.end(next, "skipped");
            return;
        }
        long began = System.currentTimeMillis();
        var out = work.resolve(UUID.randomUUID() + ".mp4");
        try {
            var result = run(moveIndexCommand(source, out), timeoutSeconds(probe.durationMs()), false);
            if (result == null || result.exit() != 0 || !Files.isRegularFile(out) || Files.size(out) == 0) {
                // 声音的格式放不进 MP4 等：原片照样能放，只是慢一点
                queue.end(next, "skipped");
                return;
            }
            save(queue, next, out, Files.size(out), began);
        } finally {
            Files.deleteIfExists(out);
        }
    }

    private void save(Queue queue, PendingPlay next, Path out, long size, long began) throws IOException {
        var key = storage.newKey();
        storage.storeFile(key, out, AttachmentService.MAX_BYTES);
        if (!queue.finish(next, key, size)) {
            // 转的时候被删了，或者网盘里传了新版本
            storage.delete(key);
            return;
        }
        log.info("video.play_done id={} size={} play_size={} ms={}", next.id(), next.size(), size,
            System.currentTimeMillis() - began);
    }

    /**
     * MP4 / MOV 的目录（moov）是不是排在画面数据（mdat）后面。只看最外层每一块的大小和名字，一块块跳过去，不读内容；
     * 不是 MP4、读到不对的地方都算不是
     */
    static boolean indexAtEnd(Path file) throws IOException {
        try (var channel = FileChannel.open(file, StandardOpenOption.READ)) {
            long total = channel.size();
            long at = 0;
            boolean data = false;
            // 正常的文件最外层只有几块；分段录的（moof）目录在最前面，走到 moov 就返回了
            for (int i = 0; i < 64 && at + 8 <= total; i++) {
                var head = ByteBuffer.allocate(16);
                while (head.hasRemaining() && channel.read(head, at + head.position()) > 0) {
                    // 读满 16 个字节，或者读到文件末尾
                }
                head.flip();
                if (head.remaining() < 8) {
                    return false;
                }
                long size = Integer.toUnsignedLong(head.getInt());
                var type = new byte[4];
                head.get(type);
                var name = new String(type, StandardCharsets.ISO_8859_1);
                if (i == 0 && !name.equals("ftyp")) {
                    return false;
                }
                if (name.equals("moov")) {
                    return data;
                }
                data |= name.equals("mdat");
                if (size == 1 && head.remaining() == 8) {
                    // 超过 4 GB 的块：真正的大小写在后面 8 个字节
                    size = head.getLong();
                }
                if (size < 8 || size > total - at) {
                    return false;
                }
                at += size;
            }
            return false;
        }
    }

    /** 画面、声音原样搬到新文件，目录放最前面（不重新编码，一两秒就好）；拍的方向跟着画面走 */
    List<String> moveIndexCommand(Path source, Path out) {
        return List.of(ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
            "-i", source.toString(),
            "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1",
            "-c", "copy", "-movflags", "+faststart", "-f", "mp4", out.toString());
    }

    /** 读出视频信息；读不出来（坏文件、超时）返回 null */
    private Probe probe(Path source) throws IOException, InterruptedException {
        // 只给输入不给输出，ffmpeg 打完信息就退出（退出码不是 0，正常）
        var result = run(List.of(ffmpeg, "-hide_banner", "-nostdin", "-i", source.toString()), PROBE_SECONDS, true);
        return result == null ? null : probeOf(result.output());
    }

    /** 从 ffmpeg -i 打出来的字里读视频信息；没有画面（不是视频）返回 null */
    static Probe probeOf(String output) {
        var video = VIDEO_LINE.matcher(output);
        if (!video.find()) {
            return null;
        }
        var rest = video.group(2);
        var size = FRAME_SIZE.matcher(rest);
        if (!size.find()) {
            return null;
        }
        var fps = FPS.matcher(rest);
        return new Probe(video.group(1), Integer.parseInt(size.group(1)), Integer.parseInt(size.group(2)),
            VideoPosters.durationOf(output), fps.find() ? Double.parseDouble(fps.group(1)) : 0);
    }

    /**
     * 定怎么转，不转返回 null：时长、尺寸读不出来的不转；
     * H.264 的只有画面大于 1080p 或者码率高、而且按目标码率估算能省两成以上才转；别的编码都转（为了各个浏览器都能放）
     */
    static Plan plan(long size, Probe probe) {
        if (probe.durationMs() == null || probe.durationMs() <= 0 || probe.width() <= 0 || probe.height() <= 0) {
            return null;
        }
        boolean bigFrame = Math.max(probe.width(), probe.height()) > LONG_SIDE;
        double seconds = probe.durationMs() / 1000.0;
        double bitrate = size * 8 / seconds;
        boolean highBitrate = bitrate > (VIDEO_BPS + AUDIO_BPS) * BITRATE_MARGIN;
        double expected = seconds * (VIDEO_BPS + AUDIO_BPS) / 8;
        boolean saves = (bigFrame || highBitrate) && expected <= size * (1 - MIN_SAVING);
        if (probe.h264() && !saves) {
            return null;
        }
        return new Plan(bigFrame, probe.fps() > MAX_FPS + 0.5);
    }

    /** 转码最多等多久：视频长度的 5 倍，至少 10 分钟（服务器只用几个线程，长视频要转一阵子） */
    static long timeoutSeconds(Integer durationMs) {
        long seconds = durationMs == null ? 0 : durationMs / 1000L;
        return Math.max(600, seconds * 5);
    }

    /** ffmpeg 的命令：按拍的方向转正（ffmpeg 默认会转），长边缩到 1920（宽高取偶数），H.264 + AAC，moov 放前面（边下边放） */
    List<String> command(Path source, Path out, Probe probe, Plan plan) {
        var filters = new ArrayList<String>();
        if (plan.scale()) {
            filters.add("scale='if(gte(iw,ih),min(" + LONG_SIDE + ",iw),-2)':'if(gte(iw,ih),-2,min(" + LONG_SIDE + ",ih))'");
        }
        // 宽高要是偶数（yuv420p 的要求）；上面缩过的已经是，没缩的原片可能不是
        filters.add("scale=trunc(iw/2)*2:trunc(ih/2)*2");
        if (plan.slowDown()) {
            filters.add("fps=" + MAX_FPS);
        }
        var command = new ArrayList<String>();
        if (Files.isExecutable(Path.of("/usr/bin/nice"))) {
            // 优先级调低：服务器上别的服务先用 CPU
            command.addAll(List.of("/usr/bin/nice", "-n", "10"));
        }
        command.addAll(List.of(ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
            "-i", source.toString(),
            "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1",
            "-vf", String.join(",", filters),
            "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-pix_fmt", "yuv420p",
            // 每秒一个关键帧：拖进度条时跳到哪里都快（默认约 8 秒一个，手机要从上一个关键帧解码过来）
            "-force_key_frames", "expr:gte(t,n_forced*1)",
            "-b:v", String.valueOf(VIDEO_BPS), "-maxrate", String.valueOf(VIDEO_BPS * 6 / 5),
            "-bufsize", String.valueOf(VIDEO_BPS * 2),
            "-c:a", "aac", "-b:a", String.valueOf(AUDIO_BPS), "-ac", "2",
            "-movflags", "+faststart", "-threads", String.valueOf(threads),
            "-f", "mp4", out.toString()));
        return command;
    }

    record Result(int exit, String output) {
    }

    /** 跑一个命令，收集屏幕输出（最多 256 KB）；超时杀掉返回 null */
    static Result run(List<String> command, long timeoutSeconds, boolean keepOutput)
        throws IOException, InterruptedException {
        var process = new ProcessBuilder(command).redirectErrorStream(true).start();
        process.getOutputStream().close();
        // 输出另开一个线程读，不然写满了缓冲 ffmpeg 会停住
        var output = new ByteArrayOutputStream();
        var reader = Thread.ofVirtual().start(() -> {
            try (InputStream in = process.getInputStream()) {
                byte[] buffer = new byte[8192];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (keepOutput && output.size() < 256 * 1024) {
                        output.write(buffer, 0, n);
                    }
                }
            } catch (IOException ignored) {
                // 进程被杀掉时流会断
            }
        });
        try {
            if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                return null;
            }
        } catch (InterruptedException e) {
            process.destroyForcibly();
            throw e;
        }
        reader.join(TimeUnit.SECONDS.toMillis(5));
        return new Result(process.exitValue(), output.toString(StandardCharsets.UTF_8));
    }
}
