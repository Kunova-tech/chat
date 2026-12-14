package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** 视频封面：ffmpeg 截一帧、按拍的方向转正、量时长；没有 ffmpeg 或视频坏了就没有封面，不报错 */
class VideoPostersTests {

    /** 测试用的视频：320×180 横着录、带「转 90 度」标记的 2 秒 mp4（手机竖着拍的就是这样），显示出来是 180×320 */
    private static Path portrait(Path dir) throws Exception {
        var target = dir.resolve("portrait.mp4");
        try (var in = VideoPostersTests.class.getResourceAsStream("/video/portrait.mp4")) {
            Files.copy(in, target);
        }
        return target;
    }

    @Test
    void readsTheDurationLineFfmpegPrints() {
        assertThat(VideoPosters.durationOf("  Duration: 00:01:23.45, start: 0.000000, bitrate: 1 kb/s")).isEqualTo(83_450);
        assertThat(VideoPosters.durationOf("Duration: 01:00:00.5, start")).isEqualTo(3_600_500);
        assertThat(VideoPosters.durationOf("Duration: N/A, start: 0")).isNull();
        assertThat(VideoPosters.durationOf("nothing here")).isNull();
    }

    @Test
    void withoutFfmpegThereIsNoPosterAndNoError(@TempDir Path dir) throws Exception {
        var video = portrait(dir);
        var posters = new VideoPosters("no-such-ffmpeg-here");
        assertThat(posters.available()).isFalse();
        assertThat(posters.poster(video)).isNull();
        // 空字符串是关掉
        assertThat(new VideoPosters("").poster(video)).isNull();
    }

    @Test
    void aPortraitVideoGetsAnUprightPosterItsSizeAndDuration(@TempDir Path dir) throws Exception {
        var posters = new VideoPosters("ffmpeg");
        assumeTrue(posters.available(), "ffmpeg is not installed here");
        var poster = posters.poster(portrait(dir));
        assertThat(poster).isNotNull();
        assertThat(poster.width()).isEqualTo(180);
        assertThat(poster.height()).isEqualTo(320);
        assertThat(poster.durationMs()).isEqualTo(2000);
        // JPEG 的文件头
        assertThat(poster.jpeg()[0] & 0xff).isEqualTo(0xFF);
        assertThat(poster.jpeg()[1] & 0xff).isEqualTo(0xD8);
    }

    @Test
    void aBrokenVideoHasNoPoster(@TempDir Path dir) throws Exception {
        var posters = new VideoPosters("ffmpeg");
        assumeTrue(posters.available(), "ffmpeg is not installed here");
        var broken = dir.resolve("broken.mp4");
        Files.write(broken, "\0\0\0\u0018ftypisom not really a video".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
        assertThat(posters.poster(broken)).isNull();
    }
}
