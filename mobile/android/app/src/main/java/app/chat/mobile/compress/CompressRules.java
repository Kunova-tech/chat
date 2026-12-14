package app.chat.mobile.compress;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 外壳压视频（{@link VideoCompressor}）压不压、压成什么样，和网页 chat/videoCompress.ts 的规矩一样。
 * 纯计算，不依赖安卓，有 JUnit 测试：
 * 超过 8 MB 的视频才试；分辨率超过 720p 或码率高才压；压成长边 1280、约 2.5 Mbps 的 H.264，帧率最多 30，声音 AAC；
 * 按目标码率估算省不到两成的不压，压完不小两成的也不用；最多等视频长度的 3 倍（至少 1 分钟）。
 */
public final class CompressRules {

    /** 比这小的视频不压：本来就传得快 */
    public static final long MIN_BYTES = 8L * 1024 * 1024;
    /** 长边最多这么多像素（720p） */
    public static final int TARGET_LONG_SIDE = 1280;
    /** 画面码率 */
    public static final int TARGET_VIDEO_BPS = 2_500_000;
    /** 声音：原来是 AAC 的原样拷过去，别的重新编码成这个码率的 AAC */
    public static final int TARGET_AUDIO_BPS = 128_000;
    /** 帧率最多 30：60 帧、慢动作的降到 30 */
    public static final int MAX_FPS = 30;
    /** 压完至少小两成才用压过的 */
    public static final double MIN_SAVING = 0.2;
    /** 原来的码率要比目标高出这么多才算「码率高」（相机录的、已经压过的不再压一遍） */
    static final double BITRATE_MARGIN = 1.25;
    /** 超过 20 分钟的不压：手机上要压很久 */
    public static final double MAX_DURATION_SEC = 20 * 60;
    /** 压了这么久以后按进度估算，照这个速度会超时的现在就放弃 */
    public static final long ESTIMATE_AFTER_MS = 10_000;

    /** 安卓里 AAC 的类型名（MediaFormat 的 MIME） */
    public static final String AAC = "audio/mp4a-latm";

    /** 压好的文件在缓存里的 id 是 uuid；别的字符一律不要，免得拼成别的路径 */
    private static final Pattern SAFE_ID = Pattern.compile("[0-9a-f-]{36}");

    private CompressRules() {}

    /** 读出来的视频信息：宽高（转不转无所谓，只看长边短边）、时长、帧率（不知道是 0）、声音类型（没有声音是 null） */
    public static final class Info {
        public final int width;
        public final int height;
        public final double durationSec;
        public final double fps;
        public final String audioMime;

        public Info(int width, int height, double durationSec, double fps, String audioMime) {
            this.width = width;
            this.height = height;
            this.durationSec = durationSec;
            this.fps = fps;
            this.audioMime = audioMime;
        }
    }

    /** 怎么压：shortSide 是缩成的短边（0 是不缩，只降码率）；capFrameRate 降到 30 帧；audio 是 copy / encode / null（没声音） */
    public static final class Plan {
        public final int shortSide;
        public final boolean capFrameRate;
        public final String audio;

        Plan(int shortSide, boolean capFrameRate, String audio) {
            this.shortSide = shortSide;
            this.capFrameRate = capFrameRate;
            this.audio = audio;
        }
    }

    /** 值得试着压一下（只看类型和大小，不读内容） */
    public static boolean worthTrying(String type, long size) {
        return type != null && type.startsWith("video/") && size > MIN_BYTES;
    }

    /** 读出视频信息以后定怎么压，不压返回 null（和网页 planCompression 一样） */
    public static Plan plan(long size, Info info) {
        if (info == null || !(info.durationSec > 0) || info.durationSec > MAX_DURATION_SEC || info.width <= 0 || info.height <= 0) {
            return null;
        }
        int longSide = Math.max(info.width, info.height);
        int shortSide = Math.min(info.width, info.height);
        boolean bigFrame = longSide > TARGET_LONG_SIDE;
        double bitrate = size * 8.0 / info.durationSec;
        boolean highBitrate = bitrate > (TARGET_VIDEO_BPS + TARGET_AUDIO_BPS) * BITRATE_MARGIN;
        if (!bigFrame && !highBitrate) {
            return null;
        }
        double expected = info.durationSec * (TARGET_VIDEO_BPS + TARGET_AUDIO_BPS) / 8;
        if (expected > size * (1 - MIN_SAVING)) {
            return null;
        }
        String audio = info.audioMime == null ? null : AAC.equals(info.audioMime) ? "copy" : "encode";
        return new Plan(bigFrame ? scaledShortSide(longSide, shortSide) : 0, info.fps > MAX_FPS + 0.5, audio);
    }

    /** 长边缩到 1280 时短边多少（双数，编码器要求）：1920×1080 → 720，1440×1080 → 960 */
    static int scaledShortSide(int longSide, int shortSide) {
        int scaled = (int) Math.round(shortSide * (double) TARGET_LONG_SIDE / longSide);
        return Math.max(2, scaled - scaled % 2);
    }

    /** 最多等多久：视频长度的 3 倍，至少 1 分钟 */
    public static long timeoutMs(double durationSec) {
        return Math.max(60_000L, (long) (durationSec * 3000));
    }

    /** 压了 spentMs、进度 fraction：超时了，或者 10 秒以后照这个速度会超时，就放弃 */
    public static boolean tooSlow(long spentMs, double fraction, long limitMs) {
        if (spentMs > limitMs) {
            return true;
        }
        return spentMs > ESTIMATE_AFTER_MS && fraction > 0 && spentMs / fraction > limitMs;
    }

    /** 压完够不够小：至少小两成才用 */
    public static boolean smallEnough(long original, long compressed) {
        return compressed > 0 && compressed <= original * (1 - MIN_SAVING);
    }

    /** 压出来的文件名：换成 .mp4（IMG_0001.MOV → IMG_0001.mp4） */
    public static String mp4Name(String name) {
        String base = name == null ? "" : name.replaceFirst("\\.[^./\\\\]{1,5}$", "");
        return (base.isEmpty() ? "video" : base) + ".mp4";
    }

    public static boolean isSafeId(String id) {
        return id != null && SAFE_ID.matcher(id).matches();
    }

    /** 安卓给的帧率可能是 59.94 这种，只当参考：0 和负数当不知道 */
    public static double fps(double given) {
        return given > 0 && given < 1000 ? given : 0;
    }

    /** 声音类型统一成小写 */
    public static String audioMime(String mime) {
        return mime == null ? null : mime.toLowerCase(Locale.ROOT);
    }
}
