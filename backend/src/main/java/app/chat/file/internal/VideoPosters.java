package app.chat.file.internal;

import app.chat.shared.image.Images;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 视频的封面：上传时用 ffmpeg 截开头一帧（按手机拍的方向转正），缩成和图片一样的缩略图，顺便量出画面尺寸和时长。
 * 消息里的相册就直接显示这张图，不用每个视频都开一个 video 去服务器读开头那一段。
 *
 * <p>没装 ffmpeg（本机开发常见）、视频坏了、超时：没有封面，前端照旧用 video 画第一帧，上传不受影响。
 * 同时最多跑两个，免得一下子发十个视频把服务器的 CPU 占满。日志不记文件名（ADR-0011）。
 */
@Component
class VideoPosters {

    private static final Logger log = LoggerFactory.getLogger(VideoPosters.class);

    /** 截一帧最多等多久（ffmpeg 只读开头一小段，正常一两秒） */
    private static final long TIMEOUT_SECONDS = 30;
    /** 截出来的一帧最多读这么多字节（4K 画面的 JPEG 也就几 MB） */
    private static final int MAX_FRAME_BYTES = 32 * 1024 * 1024;
    private static final Pattern DURATION = Pattern.compile("Duration: (\\d+):(\\d{2}):(\\d{2})(?:\\.(\\d{1,3}))?");

    /** 截出来的封面：缩略图（JPEG），画面转正后的宽高，时长（量不出来是 null） */
    record Poster(byte[] jpeg, int width, int height, Integer durationMs) {
    }

    private final String ffmpeg;
    private final Semaphore running = new Semaphore(2);
    private volatile Boolean available;

    VideoPosters(@Value("${chat.video.ffmpeg:ffmpeg}") String ffmpeg) {
        this.ffmpeg = ffmpeg == null ? "" : ffmpeg.trim();
    }

    /** 给本机上的这个视频截封面；做不出来返回 null（不抛错） */
    Poster poster(Path video) {
        if (video == null || !available()) {
            return null;
        }
        boolean acquired = false;
        try {
            acquired = running.tryAcquire(TIMEOUT_SECONDS, TimeUnit.SECONDS);
            if (!acquired) {
                log.info("video.poster_busy");
                return null;
            }
            // 先截第 0.1 秒（和网页上画第一帧一样，避开有的手机第一帧是黑的）；视频比这还短就截第 0 秒
            var frame = frame(video, "0.1");
            if (frame.jpeg().length == 0) {
                frame = frame(video, "0");
            }
            if (frame.jpeg().length == 0) {
                log.info("video.poster_none");
                return null;
            }
            var size = Images.size(new ByteArrayInputStream(frame.jpeg()));
            if (Images.tooBigToDecode(size)) {
                return null;
            }
            var thumb = Images.thumbnail(new ByteArrayInputStream(frame.jpeg()), size, 1);
            if (thumb == null) {
                return null;
            }
            return new Poster(thumb.bytes(), size.width(), size.height(), frame.durationMs());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (IOException | RuntimeException e) {
            log.info("video.poster_failed reason={}", e.getClass().getSimpleName());
            return null;
        } finally {
            if (acquired) {
                running.release();
            }
        }
    }

    private record Frame(byte[] jpeg, Integer durationMs) {
    }

    private Frame frame(Path video, String at) throws IOException, InterruptedException {
        var command = List.of(ffmpeg, "-hide_banner", "-nostdin", "-ss", at, "-i", video.toString(),
            "-frames:v", "1", "-an", "-sn", "-dn", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "pipe:1");
        var process = new ProcessBuilder(command).start();
        process.getOutputStream().close();
        // 屏幕输出（时长在这里）另开一个线程读，不然它写满了缓冲 ffmpeg 会停住
        var stderr = new ByteArrayOutputStream();
        var reader = Thread.ofVirtual().start(() -> {
            try (InputStream err = process.getErrorStream()) {
                byte[] buffer = new byte[8192];
                int n;
                while ((n = err.read(buffer)) != -1) {
                    if (stderr.size() < 256 * 1024) {
                        stderr.write(buffer, 0, n);
                    }
                }
            } catch (IOException ignored) {
                // 进程被杀掉时流会断
            }
        });
        byte[] jpeg;
        try (InputStream out = process.getInputStream()) {
            jpeg = out.readNBytes(MAX_FRAME_BYTES);
        }
        if (!process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            log.info("video.poster_timeout");
            return new Frame(new byte[0], null);
        }
        reader.join(TimeUnit.SECONDS.toMillis(5));
        if (process.exitValue() != 0) {
            return new Frame(new byte[0], durationOf(stderr.toString(StandardCharsets.UTF_8)));
        }
        return new Frame(jpeg, durationOf(stderr.toString(StandardCharsets.UTF_8)));
    }

    /** ffmpeg 打出来的「Duration: 00:01:23.45」换成毫秒；没有（直播流、坏文件写的 N/A）是 null */
    static Integer durationOf(String output) {
        var m = DURATION.matcher(output);
        if (!m.find()) {
            return null;
        }
        long ms = (Long.parseLong(m.group(1)) * 3600 + Long.parseLong(m.group(2)) * 60 + Long.parseLong(m.group(3))) * 1000;
        var fraction = m.group(4);
        if (fraction != null) {
            ms += Long.parseLong((fraction + "00").substring(0, 3));
        }
        return ms > 0 && ms <= Integer.MAX_VALUE ? (int) ms : null;
    }

    /** 第一次用时看一下有没有 ffmpeg，记住结果；没有就记一行日志，之后不再试 */
    boolean available() {
        var known = available;
        if (known != null) {
            return known;
        }
        boolean ok = false;
        if (!ffmpeg.isEmpty()) {
            try {
                var process = new ProcessBuilder(ffmpeg, "-hide_banner", "-version").redirectErrorStream(true).start();
                process.getInputStream().transferTo(java.io.OutputStream.nullOutputStream());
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
            log.warn("video.posters_off reason=ffmpeg_not_found");
        }
        available = ok;
        return ok;
    }
}
