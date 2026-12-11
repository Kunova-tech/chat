package app.chat.mobile.gallery;

/**
 * 相册面板里不依赖安卓的规则（有 JUnit 测试）：权限算成哪一档、id 的样子、一页拿多少、一段读多少。
 */
public final class GalleryRules {

    /** 能看到全部照片和视频 */
    public static final String FULL = "full";
    /** 安卓 14 起「只允许选定的照片」：只看得到用户选过的那些 */
    public static final String PARTIAL = "partial";
    /** 没给权限 */
    public static final String DENIED = "denied";

    /** 一页最多多少个 */
    public static final int MAX_PAGE = 120;
    /** 网页一次读多少（base64 前），和分享进来的文件一样 */
    public static final int MAX_CHUNK = 512 * 1024;
    /** 缩略图边长的上下限（像素） */
    public static final int MIN_THUMB = 64;
    public static final int MAX_THUMB = 512;

    private GalleryRules() {}

    /**
     * 权限算成哪一档。安卓 13 起看 READ_MEDIA_IMAGES / VIDEO，14 起只给了 USER_SELECTED 是部分；
     * 12 和以前看 READ_EXTERNAL_STORAGE
     */
    public static String access(int sdk, boolean images, boolean videos, boolean userSelected, boolean storage) {
        if (sdk >= 33) {
            // 只给了照片或只给了视频（分开问过时可能这样）也当成能看，看到多少算多少
            if (images || videos) {
                return FULL;
            }
            if (sdk >= 34 && userSelected) {
                return PARTIAL;
            }
            return DENIED;
        }
        return storage ? FULL : DENIED;
    }

    /** 相册里一项的 id：i 或 v 加 MediaStore 的数字 id（i123 是照片，v45 是视频）；不对返回 null */
    public static Parsed parse(String id) {
        if (id == null || !id.matches("[iv][0-9]{1,18}")) {
            return null;
        }
        return new Parsed(id.charAt(0) == 'v', Long.parseLong(id.substring(1)));
    }

    public static String id(boolean video, long mediaId) {
        return (video ? "v" : "i") + mediaId;
    }

    /** 原生面板里拍的、选的文件的 id：p 加序号（见 PickedFiles） */
    public static String pickedId(int n) {
        return "p" + n;
    }

    public static boolean isPickedId(String id) {
        return id != null && id.matches("p[0-9]{1,9}");
    }

    public static int pageSize(int asked) {
        return Math.max(1, Math.min(asked, MAX_PAGE));
    }

    public static int chunkSize(int asked) {
        return Math.max(1, Math.min(asked, MAX_CHUNK));
    }

    public static int thumbSize(int asked) {
        return Math.max(MIN_THUMB, Math.min(asked, MAX_THUMB));
    }

    /** MediaStore 没给类型时按扩展名猜 */
    public static String mimeType(String given, String name, boolean video) {
        if (given != null && !given.isEmpty()) {
            return given;
        }
        String lower = name == null ? "" : name.toLowerCase(java.util.Locale.ROOT);
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".heic")) return "image/heic";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".3gp")) return "video/3gpp";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".mov")) return "video/quicktime";
        return video ? "video/mp4" : "image/jpeg";
    }

    public static final class Parsed {
        public final boolean video;
        public final long mediaId;

        Parsed(boolean video, long mediaId) {
            this.video = video;
            this.mediaId = mediaId;
        }
    }
}
