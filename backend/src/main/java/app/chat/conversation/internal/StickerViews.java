package app.chat.conversation.internal;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 贴纸的小图：动图原样存着，一张常常 3–5 MB，面板里一个包就要下几十 MB（ADR-0032「小图」）。
 * 这里在后台用 ffmpeg 给每张做两份 WebP（动图照样会动，透明的还透明）：面板用的和聊天里用的，点开看大图还是原图。
 *
 * <p>一次做一张，优先级调低。做没做过只看文件在不在（{@link StickerStorage}），不记数据库：新传的马上做，
 * 以前的、重启时没做完的由 {@link #resume} 慢慢补。做不了、或者省不了多少的记一个空文件，以后直接用原图。
 * 没装 ffmpeg（本机开发常见）就都不做，照样用原图。日志不记图片内容。
 */
@Component
class StickerViews {

    private static final Logger log = LoggerFactory.getLogger(StickerViews.class);

    /** 做出来至少小两成才用 */
    static final double MIN_SAVING = 0.2;
    private static final long TIMEOUT_SECONDS = 60;

    /**
     * 一种小图。side 最长边：面板一格 76、聊天里 160，都按两倍屏算；maxFps 最多每秒几帧：面板里很多张一起动，少几帧；
     * 聊天里保持原来的流畅度。quality 是动图的画质
     */
    enum Size {
        PANEL(160, 13, 55),
        CHAT(320, 30, 65);

        final int side;
        final int maxFps;
        final int quality;

        Size(int side, int maxFps, int quality) {
            this.side = side;
            this.maxFps = maxFps;
            this.quality = quality;
        }

        /** 地址最后一段；不认识的是 null */
        static Size of(String name) {
            return switch (name) {
                case "panel" -> PANEL;
                case "chat" -> CHAT;
                default -> null;
            };
        }
    }

    private final StickerStorage storage;
    private final String ffmpeg;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(
        Thread.ofPlatform().daemon().priority(Thread.MIN_PRIORITY).name("sticker-view").factory());
    private volatile Boolean available;

    StickerViews(StickerStorage storage, @Value("${chat.video.ffmpeg:ffmpeg}") String ffmpeg) {
        this.storage = storage;
        this.ffmpeg = ffmpeg == null ? "" : ffmpeg.trim();
    }

    /** 刚存好一张：马上排上 */
    void queue(String key) {
        worker.execute(() -> make(key));
    }

    /** 以前的贴纸、重启时没做完的 */
    @Scheduled(initialDelayString = "PT20S", fixedDelayString = "PT30M")
    void resume() {
        worker.execute(() -> {
            List<String> missing;
            try {
                missing = storage.withoutViews();
            } catch (IOException | RuntimeException e) {
                log.warn("sticker.views_list_failed reason={}", e.getClass().getSimpleName());
                return;
            }
            for (var key : missing) {
                if (Thread.currentThread().isInterrupted()) {
                    return;
                }
                make(key);
            }
        });
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    /** 把这张还缺的小图做好 */
    void make(String key) {
        if (!available()) {
            return;
        }
        for (var size : Size.values()) {
            Path made = null;
            try {
                if (storage.hasView(key, size) || !storage.exists(key)) {
                    continue;
                }
                long began = System.currentTimeMillis();
                made = storage.temp();
                long before = storage.size(key);
                boolean ok = encode(storage.path(key), made, size, key.endsWith(".gif"));
                long after = ok ? Files.size(made) : 0;
                if (after == 0 || after > before * (1 - MIN_SAVING)) {
                    // 做不了、省不了多少：记下来，以后直接用原图
                    Files.write(made, new byte[0]);
                    after = 0;
                }
                storage.putView(key, size, made);
                log.info("sticker.view_done size={} bytes={} view_bytes={} ms={}", size, before, after,
                    System.currentTimeMillis() - began);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            } catch (IOException | RuntimeException e) {
                log.warn("sticker.view_failed size={} reason={}", size, e.getClass().getSimpleName());
            } finally {
                if (made != null) {
                    try {
                        Files.deleteIfExists(made);
                    } catch (IOException ignored) {
                        // 留一个临时文件不碍事
                    }
                }
            }
        }
    }

    private boolean encode(Path source, Path target, Size size, boolean animated) throws IOException, InterruptedException {
        var command = new ArrayList<String>();
        if (Files.isExecutable(Path.of("/usr/bin/nice"))) {
            command.addAll(List.of("/usr/bin/nice", "-n", "10"));
        }
        // 帧率只按整数倍减（25 → 12.5），每帧隔的时间一样，动起来不会一顿一顿；不放大
        var scale = "scale='min(%1$d,iw)':'min(%1$d,ih)':force_original_aspect_ratio=decrease:flags=lanczos".formatted(size.side);
        var filter = animated ? "fps='source_fps/ceil(source_fps/%d)',".formatted(size.maxFps) + scale : scale;
        command.addAll(List.of(ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", source.toString(),
            "-map_metadata", "-1", "-vf", filter, "-c:v", "libwebp_anim", "-q:v", String.valueOf(animated ? size.quality : 80),
            "-compression_level", "4", "-loop", "0", "-fps_mode", "passthrough", "-threads", "1", "-f", "webp", target.toString()));
        var process = new ProcessBuilder(command)
            .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        try {
            process.getOutputStream().close();
            return process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS) && process.exitValue() == 0;
        } finally {
            if (process.isAlive()) {
                process.destroyForcibly().waitFor(5, TimeUnit.SECONDS);
            }
        }
    }

    /** 第一次用时看一下有没有 ffmpeg，记住结果 */
    boolean available() {
        var known = available;
        if (known != null) {
            return known;
        }
        boolean ok = false;
        if (!ffmpeg.isEmpty()) {
            try {
                var process = new ProcessBuilder(ffmpeg, "-hide_banner", "-version")
                    .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
                ok = process.waitFor(10, TimeUnit.SECONDS) && process.exitValue() == 0;
                if (!ok) {
                    process.destroyForcibly();
                }
            } catch (IOException e) {
                ok = false;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        if (!ok) {
            log.warn("sticker.views_off reason=ffmpeg_not_found");
        }
        available = ok;
        return ok;
    }
}
