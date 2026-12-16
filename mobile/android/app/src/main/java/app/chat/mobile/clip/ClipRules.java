package app.chat.mobile.clip;

import java.util.Locale;

/** 剪贴板图片的规则（不依赖安卓，有 JUnit 测试） */
public final class ClipRules {

    private ClipRules() {}

    /** 剪贴板说明里的类型有没有图片（image/png、image/* 之类） */
    public static boolean hasImageType(String[] types) {
        if (types == null) {
            return false;
        }
        for (String type : types) {
            if (isImage(type)) {
                return true;
            }
        }
        return false;
    }

    /** 类型里第一个具体的图片类型（image/png 之类；image/* 不算，不知道是什么图） */
    public static String firstImageType(String[] types) {
        if (types == null) {
            return null;
        }
        for (String type : types) {
            if (isImage(type) && !type.endsWith("/*")) {
                return type;
            }
        }
        return null;
    }

    public static boolean isImage(String type) {
        return type != null && type.toLowerCase(Locale.ROOT).startsWith("image/");
    }

    /**
     * 粘贴进来的文件叫什么：有名字用名字；没名字（或者名字是一串数字之类、没有扩展名）按类型补一个扩展名，
     * 网页按扩展名、类型认图片
     */
    public static String fileName(String name, String type) {
        String ext = extensionFor(type);
        if (name == null || name.trim().isEmpty()) {
            return "image" + ext;
        }
        String trimmed = name.trim();
        return trimmed.contains(".") ? trimmed : trimmed + ext;
    }

    static String extensionFor(String type) {
        if (type == null) {
            return ".png";
        }
        switch (type.toLowerCase(Locale.ROOT)) {
            case "image/jpeg":
            case "image/jpg":
                return ".jpg";
            case "image/gif":
                return ".gif";
            case "image/webp":
                return ".webp";
            case "image/heic":
                return ".heic";
            default:
                return ".png";
        }
    }
}
