package app.chat.mobile.camera;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * 网页里点了「拍照 / 录像」（&lt;input type=file accept="image/*" capture&gt;）该怎么办：纯计算，方便测试。
 * 只有 accept 正好是 image/* 或 video/*、带 capture、安卓 10 起（写相册不用存储权限）才由外壳自己开系统相机，
 * 不带 capture、只要图片 / 视频的（「从相册选」、换头像）用系统的照片选择器（像相册那样一格一格的），见 {@link #gallery}。
 * 别的情况照旧交给 Capacitor（选文件）。
 */
public final class CaptureRequest {

    public enum Kind {
        /** 系统相机拍照，存进相册 DCIM/Chat */
        PHOTO,
        /** 系统相机录像，存进相册 DCIM/Chat */
        VIDEO,
        /** 不是拍照录像：交给 Capacitor 原来的做法 */
        DEFAULT,
    }

    /** 照片选择器里显示什么 */
    public enum Gallery {
        /** 不是从相册选：拍照录像或选文件 */
        NONE,
        IMAGES,
        VIDEOS,
        IMAGES_AND_VIDEOS,
    }

    /** 照片选择器一次最多选几个（和一条消息最多 10 个附件一样） */
    public static final int GALLERY_MAX_ITEMS = 10;

    /** 安卓 10（API 29）起 MediaStore 能写 RELATIVE_PATH，不用存储权限 */
    public static final int MIN_SDK = 29;

    /** 相册里的文件夹 */
    public static final String RELATIVE_PATH = "DCIM/Chat";

    /** 附件上限 2 GB（后端 AttachmentService.MAX_BYTES，网页分片传）；让相机提前 2 MB 停，有的相机会超一点 */
    public static final long VIDEO_SIZE_LIMIT = 2L * 1024 * 1024 * 1024 - 2L * 1024 * 1024;

    /** 录像最长 10 分钟（一般先到大小上限） */
    public static final int VIDEO_DURATION_LIMIT_SECONDS = 600;

    private CaptureRequest() {}

    /** @param acceptTypes WebChromeClient.FileChooserParams.getAcceptTypes()，可能有空串、逗号连着的 */
    public static Kind decide(String[] acceptTypes, boolean capture, int sdk) {
        if (!capture || sdk < MIN_SDK || acceptTypes == null) {
            return Kind.DEFAULT;
        }
        List<String> types = types(acceptTypes);
        if (types.size() != 1) {
            return Kind.DEFAULT;
        }
        switch (types.get(0)) {
            case "image/*":
                return Kind.PHOTO;
            case "video/*":
                return Kind.VIDEO;
            default:
                return Kind.DEFAULT;
        }
    }

    /**
     * 选文件时该不该开照片选择器：不带 capture，accept 只有 image/*、video/* 这两种（可以都有）。
     * 什么都没写（曲别针「添加文件」）、有别的类型（比如 .pdf）的照旧用系统的选文件界面。
     * 安卓 11 以下没有照片选择器时，androidx 自己退回系统的选文件界面（只显示图片、视频），这里不用管版本
     */
    public static Gallery gallery(String[] acceptTypes, boolean capture) {
        if (capture || acceptTypes == null) {
            return Gallery.NONE;
        }
        boolean images = false;
        boolean videos = false;
        for (String type : types(acceptTypes)) {
            if (type.equals("image/*")) {
                images = true;
            } else if (type.equals("video/*")) {
                videos = true;
            } else {
                return Gallery.NONE;
            }
        }
        if (images && videos) {
            return Gallery.IMAGES_AND_VIDEOS;
        }
        return images ? Gallery.IMAGES : videos ? Gallery.VIDEOS : Gallery.NONE;
    }

    /** accept 拆成一个个类型：可能有空串、逗号连着的、大小写混着的 */
    private static List<String> types(String[] acceptTypes) {
        List<String> types = new ArrayList<>();
        for (String entry : acceptTypes) {
            if (entry == null) {
                continue;
            }
            for (String part : entry.split(",")) {
                String type = part.trim().toLowerCase(Locale.ROOT);
                if (!type.isEmpty()) {
                    types.add(type);
                }
            }
        }
        return types;
    }

    /** 相册里的文件名：IMG_20261209_101500.jpg、VID_20261209_101500.mp4（手机所在时区） */
    public static String fileName(Kind kind, long timeMillis, TimeZone zone) {
        SimpleDateFormat format = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.ROOT);
        format.setTimeZone(zone);
        String stamp = format.format(new Date(timeMillis));
        return kind == Kind.VIDEO ? "VID_" + stamp + ".mp4" : "IMG_" + stamp + ".jpg";
    }

    public static String mimeType(Kind kind) {
        return kind == Kind.VIDEO ? "video/mp4" : "image/jpeg";
    }

    /** 相机回来以后：拍好了（有内容）才交给网页 */
    public static boolean send(boolean resultOk, long size) {
        return resultOk && size > 0;
    }

    /** 相册里先建好的条目还是空的（取消了、相机没写进来）：删掉。有内容的就算取消也留在相册里，不丢东西 */
    public static boolean discard(long size) {
        return size <= 0;
    }
}
