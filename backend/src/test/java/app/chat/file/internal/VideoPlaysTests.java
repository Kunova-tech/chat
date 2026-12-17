package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.file.internal.VideoPlays.Plan;
import app.chat.file.internal.VideoPlays.Probe;
import org.junit.jupiter.api.Test;

/** 视频的播放版：从 ffmpeg 的输出读视频信息，定转不转、怎么转（真的转码在 FileFlowTests，要装了 ffmpeg） */
class VideoPlaysTests {

    private static final long MB = 1024 * 1024;

    @Test
    void readsCodecSizeAndFrameRateFromWhatFfmpegPrints() {
        var output = """
            Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'x':
              Duration: 00:01:00.00, start: 0.000000, bitrate: 15000 kb/s
              Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc), 3840x2160, 14800 kb/s, 59.94 fps, 59.94 tbr, 600 tbn (default)
              Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 160 kb/s (default)
            """;
        var probe = VideoPlays.probeOf(output);
        assertThat(probe).isEqualTo(new Probe("hevc", 3840, 2160, 60_000, 59.94));
        assertThat(probe.h264()).isFalse();
    }

    @Test
    void aFileWithoutPictureIsNotAVideo() {
        assertThat(VideoPlays.probeOf("""
              Duration: 00:00:05.00, start: 0.000000, bitrate: 128 kb/s
              Stream #0:0(und): Audio: aac (LC), 44100 Hz, stereo, fltp, 128 kb/s
            """)).isNull();
        assertThat(VideoPlays.probeOf("x.mp4: Invalid data found when processing input")).isNull();
    }

    @Test
    void aBigPhoneVideoIsScaledDownAndSlowedTo30Frames() {
        // iPhone 4K 60 帧一分钟约 400 MB
        var plan = VideoPlays.plan(400 * MB, new Probe("hevc", 3840, 2160, 60_000, 59.94));
        assertThat(plan).isEqualTo(new Plan(true, true));
        // 4K 30 帧 H.264 一分钟两三百 MB：缩小，不降帧率
        assertThat(VideoPlays.plan(250 * MB, new Probe("h264", 3840, 2160, 60_000, 30))).isEqualTo(new Plan(true, false));
        // 1080p 30 帧 H.264 一分钟一百多 MB：不用缩小，只降码率
        assertThat(VideoPlays.plan(110 * MB, new Probe("h264", 1920, 1080, 60_000, 30))).isEqualTo(new Plan(false, false));
    }

    @Test
    void aSmallH264VideoIsPlayedAsItIs() {
        // 1080p、码率不高（一分钟 30 MB）：不转
        assertThat(VideoPlays.plan(30 * MB, new Probe("h264", 1920, 1080, 60_000, 30))).isNull();
        // 720p 当然也不转
        assertThat(VideoPlays.plan(15 * MB, new Probe("h264", 1280, 720, 60_000, 30))).isNull();
        // 4K，但已经压得很小（一分钟 30 MB）：转了也省不到两成，不转
        assertThat(VideoPlays.plan(30 * MB, new Probe("h264", 3840, 2160, 60_000, 30))).isNull();
    }

    @Test
    void otherCodecsAreConvertedEvenWhenSmallSoEveryBrowserCanPlayThem() {
        assertThat(VideoPlays.plan(5 * MB, new Probe("hevc", 1280, 720, 60_000, 30))).isEqualTo(new Plan(false, false));
        assertThat(VideoPlays.plan(2 * MB, new Probe("vp9", 640, 360, 20_000, 30))).isEqualTo(new Plan(false, false));
    }

    @Test
    void withoutDurationOrSizeNothingIsConverted() {
        assertThat(VideoPlays.plan(50 * MB, new Probe("hevc", 1920, 1080, null, 30))).isNull();
        assertThat(VideoPlays.plan(50 * MB, new Probe("hevc", 0, 0, 60_000, 30))).isNull();
    }

    @Test
    void longVideosGetMoreTime() {
        assertThat(VideoPlays.timeoutSeconds(null)).isEqualTo(600);
        assertThat(VideoPlays.timeoutSeconds(30_000)).isEqualTo(600);
        assertThat(VideoPlays.timeoutSeconds(20 * 60_000)).isEqualTo(6000);
    }
}
