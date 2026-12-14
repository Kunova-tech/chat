package app.chat.mobile.gallery;

import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 原生相册面板里不依赖安卓的规则（有 JUnit 测试）：点一下选上还是取消、为什么选不上、第几个、往上滑铺满。
 * 大小上限、还能加几个由网页在打开面板时给（网页 api/files.ts 的 MAX_FILE_BYTES、MAX_VIDEO_BYTES、BIG_VIDEO_TYPES）。
 */
public final class SheetRules {

    /** 选不上的原因 */
    public enum Notice { NONE, TOO_LARGE, TOO_MANY }

    /** 打开面板时网页给的限制 */
    public static final class Limits {
        /** 还能加几个附件（一条消息最多 10 个，输入框里已经有的要减掉） */
        public final int room;
        public final long maxFileBytes;
        public final long maxVideoBytes;
        /** 能按视频上限算的类型（小写，不带参数） */
        public final Set<String> bigVideoTypes;

        public Limits(int room, long maxFileBytes, long maxVideoBytes, Set<String> bigVideoTypes) {
            this.room = Math.max(0, room);
            this.maxFileBytes = maxFileBytes;
            this.maxVideoBytes = maxVideoBytes;
            this.bigVideoTypes = bigVideoTypes == null ? Collections.emptySet() : bigVideoTypes;
        }
    }

    /** 往上滑多少像素（dp）算要铺满、往下拉多少算要缩回 / 关掉，和网页面板一样 */
    public static final int EXPAND_DRAG_DP = 30;
    public static final int COLLAPSE_DRAG_DP = 60;

    private SheetRules() {}

    /** 这个类型的文件最大多大 */
    public static long maxBytes(String type, Limits limits) {
        String base = type == null ? "" : type.split(";")[0].trim().toLowerCase(Locale.ROOT);
        return limits.bigVideoTypes.contains(base) ? limits.maxVideoBytes : limits.maxFileBytes;
    }

    /** 点了一项：选上或取消（直接改 selected），选不上时返回原因 */
    public static Notice toggle(List<String> selected, String id, long size, String type, Limits limits) {
        if (selected.remove(id)) {
            return Notice.NONE;
        }
        if (size > maxBytes(type, limits)) {
            return Notice.TOO_LARGE;
        }
        if (selected.size() >= limits.room) {
            return Notice.TOO_MANY;
        }
        selected.add(id);
        return Notice.NONE;
    }

    /**
     * 点一格时点的是不是右上角的圈（选上 / 取消）。圈 24dp、离边 6dp，手指粗，按右上角 48dp 见方算；
     * 别的地方是看大图（网页说能看时，见 GallerySheet.preview）
     */
    public static boolean onCheck(float x, float y, int width, float density) {
        float area = 48 * density;
        return x >= width - area && y <= area;
    }

    /** 角上的数字：第几个选的，没选是 0 */
    public static int order(List<String> selected, String id) {
        return selected.indexOf(id) + 1;
    }

    /**
     * 在标题那条上拖完手：往上超过 30dp 铺满；往下超过 60dp 时铺满的缩回去、没铺满的关掉。
     * 返回 1 = 铺满，0 = 不变，-1 = 缩回，-2 = 关掉
     */
    public static int afterDrag(float dyDp, boolean expanded) {
        if (dyDp < -EXPAND_DRAG_DP) {
            return expanded ? 0 : 1;
        }
        if (dyDp > COLLAPSE_DRAG_DP) {
            return expanded ? -1 : -2;
        }
        return 0;
    }

    /** 「准备中 37%」里的数：0–100 */
    public static int percent(double fraction) {
        if (Double.isNaN(fraction)) {
            return 0;
        }
        return (int) Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    }

    /** 视频时长：1:05、12:30、1:02:03（和网页 formatDuration 一样） */
    public static String duration(long ms) {
        long total = Math.round(ms / 1000.0);
        long h = total / 3600;
        long m = (total % 3600) / 60;
        long s = total % 60;
        return h > 0 ? String.format(Locale.ROOT, "%d:%02d:%02d", h, m, s) : String.format(Locale.ROOT, "%d:%02d", m, s);
    }
}
