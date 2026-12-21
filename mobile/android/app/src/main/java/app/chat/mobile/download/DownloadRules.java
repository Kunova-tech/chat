package app.chat.mobile.download;

import java.io.ByteArrayOutputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 网页里点「下载」时外壳怎么存（不依赖安卓，方便测）：
 * 文件名从服务器的 Content-Disposition 里拿（中文名在 filename* 里，安卓自带的 URLUtil.guessFileName 认不出），
 * 图片存进相册（Pictures/Chat），视频存进 Movies/Chat，别的存进「下载」
 */
public final class DownloadRules {

    public enum Folder { PICTURES, MOVIES, DOWNLOADS }

    /** 存到相册、下载里的子文件夹 */
    public static final String SUBFOLDER = "Chat";

    private static final Pattern EXTENDED = Pattern.compile("filename\\*\\s*=\\s*([^';]*)'[^']*'([^;]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern QUOTED = Pattern.compile("(?:^|;)\\s*filename\\s*=\\s*\"((?:\\\\.|[^\"\\\\])*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern PLAIN = Pattern.compile("(?:^|;)\\s*filename\\s*=\\s*([^\";]+)", Pattern.CASE_INSENSITIVE);

    private DownloadRules() {
    }

    /** 只接网页里的 http(s) 链接；blob:、data: 这种外壳拿不到内容 */
    public static boolean canDownload(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase(Locale.ROOT);
        return lower.startsWith("https://") || lower.startsWith("http://");
    }

    /** Content-Disposition 里的文件名，先看 filename*（UTF-8），再看 filename；都没有回 null */
    public static String fileName(String contentDisposition) {
        if (contentDisposition == null || contentDisposition.isEmpty()) return null;
        Matcher m = EXTENDED.matcher(contentDisposition);
        if (m.find()) {
            String decoded = percentDecode(m.group(2).trim(), charset(m.group(1)));
            String safe = safeName(decoded);
            if (safe != null) return safe;
        }
        m = QUOTED.matcher(contentDisposition);
        if (m.find()) {
            String safe = safeName(m.group(1).replaceAll("\\\\(.)", "$1"));
            if (safe != null) return safe;
        }
        m = PLAIN.matcher(contentDisposition);
        if (m.find()) return safeName(m.group(1).trim());
        return null;
    }

    /** 存到哪：看类型，类型说不清（octet-stream）时看扩展名 */
    public static Folder folder(String mimeType, String fileName) {
        String type = mimeType == null ? "" : mimeType.toLowerCase(Locale.ROOT);
        if (type.startsWith("image/")) return Folder.PICTURES;
        if (type.startsWith("video/")) return Folder.MOVIES;
        String ext = extension(fileName);
        switch (ext) {
            case "jpg": case "jpeg": case "png": case "gif": case "webp": case "heic": case "heif": case "bmp":
                return Folder.PICTURES;
            case "mp4": case "mov": case "m4v": case "webm": case "3gp": case "mkv":
                return Folder.MOVIES;
            default:
                return Folder.DOWNLOADS;
        }
    }

    /** 去掉路径、控制字符和文件系统不认的字符；剩下空的回 null */
    static String safeName(String name) {
        if (name == null) return null;
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        String base = name.substring(slash + 1);
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < base.length(); i++) {
            char c = base.charAt(i);
            if (c < 0x20 || c == 0x7f || ":*?\"<>|".indexOf(c) >= 0) out.append('_');
            else out.append(c);
        }
        String s = out.toString().trim();
        while (s.startsWith(".")) s = s.substring(1);
        return s.isEmpty() ? null : s;
    }

    private static String extension(String fileName) {
        if (fileName == null) return "";
        int dot = fileName.lastIndexOf('.');
        return dot < 0 ? "" : fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static Charset charset(String name) {
        try {
            return name == null || name.isEmpty() ? StandardCharsets.UTF_8 : Charset.forName(name.trim());
        } catch (RuntimeException e) {
            return StandardCharsets.UTF_8;
        }
    }

    private static String percentDecode(String s, Charset cs) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '%' && i + 2 < s.length()) {
                int hi = Character.digit(s.charAt(i + 1), 16);
                int lo = Character.digit(s.charAt(i + 2), 16);
                if (hi >= 0 && lo >= 0) {
                    bytes.write(hi * 16 + lo);
                    i += 2;
                    continue;
                }
            }
            byte[] raw = String.valueOf(c).getBytes(cs);
            bytes.write(raw, 0, raw.length);
        }
        return new String(bytes.toByteArray(), cs);
    }
}
