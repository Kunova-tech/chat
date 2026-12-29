package app.chat.file.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * 断网时改的（ADR-0040）：编辑器断线后改动只在那台设备上，连上网后把整份内容（编辑器自己的格式）交上来，
 * 由文档服务器转成原来的格式，存成新的一版。断网以后有别人存过、或者现在不能改这个文件了，就不盖，另存一份。
 */
@Service
class OfficeOffline {

    private static final Logger log = LoggerFactory.getLogger(OfficeOffline.class);

    /** 大家都离开以后文档服务器约 10 秒才存新的一版；没人了还要再等这么久，不然它后存的那版会盖在上面 */
    private static final Duration SETTLE = Duration.ofSeconds(20);
    /** 断线前改的由文档服务器自己存：它发现断线、存好，最多比断线晚这么久 */
    private static final Duration LEFTOVER = Duration.ofSeconds(90);
    /** 各种文件的内容开头是什么 */
    private static final Map<String, String> HEADS = Map.of("xlsx", "XLSY;", "docx", "DOCY;", "pptx", "PPTY;");
    static final Map<String, String> TYPES = Map.of(
        "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation");

    /** save 可以存成新的一版；busy 还有人开着（或者刚走，还没存好），等一下再问；copy 只能另存一份 */
    enum State { SAVE, BUSY, COPY }

    /** base 是断网前打开的第几版，away 是断网到现在过了多少毫秒 */
    record Edit(boolean drive, UUID id, int base, long away) {
    }

    /** copied 是另存了一份；name 是存成了什么名字，mine 是另存在「我的文件」里（不然在原来的文件夹） */
    record Result(boolean copied, String name, boolean mine) {
    }

    /** 转换时文档服务器来取的内容 */
    private final Map<UUID, Path> handing = new ConcurrentHashMap<>();
    /** 这一场什么时候发现没人了 */
    private final Map<String, Instant> empty = new ConcurrentHashMap<>();
    private final Semaphore converting = new Semaphore(2);
    /** 存好了的：回答在路上丢了、同一份内容再传来时直接告诉它结果，不再存一次 */
    private final Map<Sent, Done> done = new ConcurrentHashMap<>();

    private record Sent(UUID userId, UUID send) {
    }

    private record Done(Result result, Instant at) {
    }

    private final AttachmentVersions versions;
    private final DriveVersions driveVersions;
    private final DriveService drive;
    private final UserDirectory directory;
    private final OfficeServer server;
    private final OfficeProperties props;

    OfficeOffline(AttachmentVersions versions, DriveVersions driveVersions, DriveService drive, UserDirectory directory,
                  OfficeServer server, OfficeProperties props) {
        this.versions = versions;
        this.driveVersions = driveVersions;
        this.drive = drive;
        this.directory = directory;
        this.server = server;
        this.props = props;
    }

    State state(UUID userId, Edit edit) {
        if (!props.configured()) {
            throw unavailable();
        }
        int version;
        UUID by;
        Instant at;
        try {
            if (edit.drive()) {
                var open = driveVersions.openable(userId, edit.id());
                // 空间满了照样存，和编辑器自己存回来的一样：改了半天的不能丢
                if ("viewer".equals(open.locked())) {
                    return State.COPY;
                }
                version = open.row().version();
                by = open.row().versionBy();
                at = open.row().versionAt();
            } else {
                var row = versions.changeable(edit.id(), userId);
                version = row.version();
                by = row.editedBy();
                at = row.editedAt();
            }
        } catch (ApiException e) {
            return State.COPY;
        }
        if (version != edit.base()) {
            // 多出来的那一版是不是断线前自己改的（文档服务器替他存的）：这份内容里都有
            boolean mine = version == edit.base() + 1 && userId.equals(by) && at != null
                && at.isBefore(Instant.now().minusMillis(edit.away()).plus(LEFTOVER));
            if (!mine) {
                return State.COPY;
            }
        }
        return quiet(OfficeEditing.key(edit.drive(), edit.id(), version)) ? State.SAVE : State.BUSY;
    }

    private boolean quiet(String key) {
        var now = Instant.now();
        empty.values().removeIf(t -> t.isBefore(now.minus(Duration.ofHours(1))));
        return switch (server.session(key)) {
            case NONE -> true;
            case OPEN -> {
                empty.remove(key);
                yield false;
            }
            case EMPTY -> !empty.computeIfAbsent(key, k -> now).isAfter(now.minus(SETTLE));
        };
    }

    /** send 是这份内容的编号，同一份只存一次。copy：等了很久还有人开着，不等了，另存一份 */
    Result save(UUID userId, Edit edit, UUID send, String name, String lang, boolean copy, InputStream content) {
        var now = Instant.now();
        done.values().removeIf(d -> d.at().isBefore(now.minus(Duration.ofHours(6))));
        var before = done.get(new Sent(userId, send));
        if (before != null) {
            return before.result();
        }
        var result = store(userId, edit, name, lang, copy, content);
        done.put(new Sent(userId, send), new Done(result, now));
        return result;
    }

    private Result store(UUID userId, Edit edit, String name, String lang, boolean copy, InputStream content) {
        if (!props.configured()) {
            throw unavailable();
        }
        var extension = DocumentPreviews.extension(name);
        var head = HEADS.get(extension);
        if (head == null) {
            throw notContent();
        }
        if (!copy && state(userId, edit) == State.BUSY) {
            throw busy();
        }
        Path raw = null;
        Path file = null;
        var hand = UUID.randomUUID();
        boolean mayConvert = false;
        try {
            raw = Files.createTempFile("offline", ".bin");
            Files.copy(content, raw, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            try (var in = Files.newInputStream(raw)) {
                if (!new String(in.readNBytes(head.length()), StandardCharsets.US_ASCII).equals(head)) {
                    throw notContent();
                }
            }
            mayConvert = converting.tryAcquire(20, TimeUnit.SECONDS);
            if (!mayConvert) {
                throw unavailable();
            }
            handing.put(hand, raw);
            file = Files.createTempFile("offline", ".tmp");
            server.convert(hand, extension, file);
            // 转的时候可能又有人存了、打开了：再看一次
            var state = copy ? State.COPY : state(userId, edit);
            if (state == State.BUSY) {
                throw busy();
            }
            if (state == State.SAVE) {
                if (edit.drive()) {
                    driveVersions.saveEdited(edit.id(), userId, file);
                } else {
                    versions.save(edit.id(), userId, file);
                }
                log.info("office.offline_saved drive={} id={}", edit.drive(), edit.id());
                return new Result(false, name, false);
            }
            var person = directory.findAll(List.of(userId)).get(userId);
            var made = drive.keepOffline(userId, edit.drive() ? edit.id() : null,
                copyName(name, person == null ? "" : person.displayName(), lang), TYPES.get(extension), file);
            log.info("office.offline_copied drive={} id={} copy={}", edit.drive(), edit.id(), made.id());
            return new Result(true, made.name(), made.mine());
        } catch (IOException e) {
            log.warn("office.offline_failed drive={} id={} error={}", edit.drive(), edit.id(), e.getClass().getSimpleName());
            throw new ApiException(HttpStatus.BAD_GATEWAY, "offline_not_converted", "The changes couldn't be saved right now");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } finally {
            handing.remove(hand);
            if (mayConvert) {
                converting.release();
            }
            for (var path : new Path[] {raw, file}) {
                try {
                    if (path != null) {
                        Files.deleteIfExists(path);
                    }
                } catch (IOException e) {
                    log.warn("office.temp_left");
                }
            }
        }
    }

    /** 文档服务器来取要转的内容，见 OfficeEditing.file */
    byte[] handed(UUID id) {
        var path = handing.get(id);
        try {
            return path == null ? null : Files.readAllBytes(path);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** 「门店补货（林静断网时改的）.xlsx」 */
    static String copyName(String name, String person, String lang) {
        int dot = name.lastIndexOf('.');
        boolean english = lang != null && lang.toLowerCase(Locale.ROOT).startsWith("en");
        var note = english ? " (" + person + "'s offline edits)" : "（" + person + "断网时改的）";
        var tail = note + name.substring(dot);
        int keep = Math.max(1, Math.min(dot, DriveService.MAX_NAME - tail.length()));
        if (keep < dot && Character.isHighSurrogate(name.charAt(keep - 1))) {
            keep--;
        }
        return name.substring(0, keep) + tail;
    }

    private static ApiException busy() {
        return new ApiException(HttpStatus.CONFLICT, "offline_busy", "Someone still has this file open");
    }

    private static ApiException unavailable() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "editing_unavailable", "Editing isn't available right now");
    }

    private static ApiException notContent() {
        return new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "offline_not_content", "This isn't a document from the editor");
    }
}
