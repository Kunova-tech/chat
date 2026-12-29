package app.chat.file.internal;

import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 发视频前的剪辑（像别的 App 发视频前的「编辑」）：剪掉头尾、裁画面、往左转、左右翻。用 ffmpeg 重新编码一份新视频，
 * 剪掉、裁掉的部分在新文件里一帧都不留（不用「不重新编码直接切」：那样会从前一个关键帧开始，剪掉的开头还会露出来）。
 *
 * <p>画面上的坐标都按浏览器里看到的样子（ffmpeg 默认也按手机拍的方向先转正）：先裁，再顺时针转 turn 个 90°，最后左右翻。
 * 和别的服务共用一台服务器：同时只剪一个，优先级调低（nice）。剪出来的长边最多 1920（1080p），H.264 + AAC。
 * 日志不记文件名（ADR-0011）。
 */
@Component
class VideoEdits {

    private static final Logger log = LoggerFactory.getLogger(VideoEdits.class);

    /** 剪出来的视频长边最多这么多像素（1080p）：发出去的就是它（下载也是它），服务器再照常转 1080p 的播放版（不超过 1080p、码率不高的就直接播它） */
    static final int LONG_SIDE = 1920;
    /** 画质：x264 的 crf，数越小越清楚（20 肉眼看和原片差不多） */
    static final int CRF = 20;
    /** 剪出来至少这么长 */
    static final int MIN_MS = 300;
    /** 裁出来的画面最小边长 */
    static final int MIN_SIDE = 16;
    /** 前面有人在剪，最多等多久 */
    private static final long WAIT_MINUTES = 10;

    /** 怎么剪：从 startMs 到 endMs；crop 是要留的那块（null 是整个画面）；turn 顺时针转几个 90°；flip 转完再左右翻 */
    record Edit(int startMs, int endMs, Crop crop, int turn, boolean flip) {

        /** 数对不对（不看视频本身）：时间不倒着、不太短，框不是负的、不太小，转 0–3 下 */
        boolean valid() {
            return startMs >= 0 && endMs - startMs >= MIN_MS && turn >= 0 && turn <= 3
                && (crop == null || crop.x() >= 0 && crop.y() >= 0 && crop.w() >= MIN_SIDE && crop.h() >= MIN_SIDE);
        }
    }

    record Crop(int x, int y, int w, int h) {
    }

    /** 等前面的剪完等太久了 */
    static class BusyException extends Exception {
    }

    private final VideoPosters posters;
    private final String ffmpeg;
    private final int threads;
    private final Path work;
    private final Semaphore running = new Semaphore(1, true);

    VideoEdits(VideoPosters posters,
               @Value("${chat.video.ffmpeg:ffmpeg}") String ffmpeg,
               @Value("${chat.video.transcode-threads:2}") int threads,
               @Value("${chat.files.root}") Path root) throws IOException {
        this.posters = posters;
        this.ffmpeg = ffmpeg == null ? "" : ffmpeg.trim();
        this.threads = Math.max(1, threads);
        // 剪出来的先写在这里，写完再放进存储；上次没剪完（重启了）留下的删掉
        this.work = root.toAbsolutePath().normalize().resolve(".edits");
        Files.createDirectories(work);
        try (DirectoryStream<Path> leftovers = Files.newDirectoryStream(work)) {
            for (var file : leftovers) {
                Files.deleteIfExists(file);
            }
        }
    }

    /** 这台服务器能不能剪（有没有 ffmpeg） */
    boolean available() {
        return !ffmpeg.isEmpty() && posters.available();
    }

    /**
     * 剪一个视频，返回剪好的文件（在工作目录里，调用方放进存储后会被删掉）；剪不出来返回 null。
     * 前面有人在剪就排队，等太久抛 {@link BusyException}
     */
    Path make(Path source, Edit edit) throws IOException, InterruptedException, BusyException {
        if (!running.tryAcquire(WAIT_MINUTES, TimeUnit.MINUTES)) {
            throw new BusyException();
        }
        var out = work.resolve(UUID.randomUUID() + ".mp4");
        try {
            long began = System.currentTimeMillis();
            var result = VideoPlays.run(command(source, out, edit), VideoPlays.timeoutSeconds(edit.endMs() - edit.startMs()), false);
            if (result == null || result.exit() != 0 || !Files.isRegularFile(out) || Files.size(out) == 0) {
                log.info("video.edit_failed exit={}", result == null ? "timeout" : result.exit());
                Files.deleteIfExists(out);
                return null;
            }
            log.info("video.edit_done size={} ms={}", Files.size(out), System.currentTimeMillis() - began);
            return out;
        } catch (IOException | RuntimeException | InterruptedException e) {
            Files.deleteIfExists(out);
            throw e;
        } finally {
            running.release();
        }
    }

    /** ffmpeg 的画面处理：裁、转、翻，长边缩到 1920，宽高取偶数 */
    static String filters(Edit edit) {
        var filters = new ArrayList<String>();
        var c = edit.crop();
        if (c != null) {
            // 网页量的画面尺寸和 ffmpeg 的差一两个像素时，框别出画面
            filters.add("crop='min(" + c.w() + ",iw)':'min(" + c.h() + ",ih)':'min(" + c.x() + ",iw-ow)':'min(" + c.y() + ",ih-oh)'");
        }
        switch (edit.turn()) {
            case 1 -> filters.add("transpose=clock");
            case 2 -> filters.add("hflip,vflip");
            case 3 -> filters.add("transpose=cclock");
            default -> {
                // 不转
            }
        }
        if (edit.flip()) {
            filters.add("hflip");
        }
        filters.add("scale='if(gte(iw,ih),min(" + LONG_SIDE + ",iw),-2)':'if(gte(iw,ih),-2,min(" + LONG_SIDE + ",ih))'");
        filters.add("scale=trunc(iw/2)*2:trunc(ih/2)*2");
        return String.join(",", filters);
    }

    List<String> command(Path source, Path out, Edit edit) {
        var command = new ArrayList<String>();
        if (Files.isExecutable(Path.of("/usr/bin/nice"))) {
            command.addAll(List.of("/usr/bin/nice", "-n", "10"));
        }
        // -ss 放在 -i 前面：跳得快，重新编码时也是准的
        command.addAll(List.of(ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
            "-ss", seconds(edit.startMs()), "-i", source.toString(), "-t", seconds(edit.endMs() - edit.startMs()),
            "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1",
            "-vf", filters(edit),
            "-c:v", "libx264", "-preset", "veryfast", "-crf", String.valueOf(CRF), "-profile:v", "high", "-pix_fmt", "yuv420p",
            // 每秒一个关键帧：拖进度条时跳到哪里都快（默认约 8 秒一个，手机要从上一个关键帧解码过来）
            "-force_key_frames", "expr:gte(t,n_forced*1)",
            "-c:a", "aac", "-b:a", String.valueOf(VideoPlays.AUDIO_BPS), "-ac", "2",
            "-movflags", "+faststart", "-threads", String.valueOf(threads),
            "-f", "mp4", out.toString()));
        return command;
    }

    private static String seconds(int ms) {
        return String.format(Locale.ROOT, "%.3f", ms / 1000.0);
    }
}
