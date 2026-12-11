package app.chat.mobile.share;

import java.util.ArrayList;
import java.util.List;

/**
 * 别的 App 分享进来的东西该带上哪些：文字一条；文件最多 10 个（和网页一条消息的附件上限一样），
 * 单个超过上限的不带，名字告诉网页。上限由网页给（新网页让外壳自己上传，给 2 GB）；
 * 旧网页不给，用以前的 25 MB（视频 100 MB）：旧网页要把文件整个读进内存。纯计算，方便测试。
 */
public final class SharedItems {

    public static final int MAX_FILES = 10;
    public static final long MAX_FILE_BYTES = 25L * 1024 * 1024;
    public static final long MAX_VIDEO_BYTES = 100L * 1024 * 1024;
    /** 网页给的上限最大能是多少：和后端一个文件的上限一样 2 GB */
    public static final long MAX_GIVEN_BYTES = 2L * 1024 * 1024 * 1024;

    private SharedItems() {}

    /** 旧网页（没给上限）时这种类型的文件最多多大：视频 100 MB，别的 25 MB */
    public static long maxBytesFor(String type) {
        return type != null && type.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
    }

    /** 分享进来的一个文件。size 是 -1 表示对方没说多大，复制时再量 */
    public static final class Candidate {
        public final String uri;
        public final String name;
        public final String type;
        public final long size;

        public Candidate(String uri, String name, String type, long size) {
            this.uri = uri;
            this.name = name;
            this.type = type;
            this.size = size;
        }
    }

    public static final class Plan {
        /** 没有文字时是 null */
        public final String text;
        public final List<Candidate> files;
        public final List<String> tooLarge;
        /** 超过 10 个、没带上的文件数 */
        public final int ignored;

        Plan(String text, List<Candidate> files, List<String> tooLarge, int ignored) {
            this.text = text;
            this.files = files;
            this.tooLarge = tooLarge;
            this.ignored = ignored;
        }
    }

    /**
     * 只收别的 App 用自己的 content provider 交过来的文件。file:// 和我们自己包名下的 provider 一律不收：
     * 恶意 App 可以「分享」我们自己的私有文件（比如 WebView 的 Cookie 数据库），我们的进程读得到，用户点一下发送就传进聊天了
     */
    public static boolean safeSource(String scheme, String authority, String ownPackage) {
        if (scheme == null || !scheme.equalsIgnoreCase("content") || authority == null || authority.isEmpty()) {
            return false;
        }
        String a = authority.toLowerCase(java.util.Locale.ROOT);
        String own = ownPackage.toLowerCase(java.util.Locale.ROOT);
        return !a.equals(own) && !a.startsWith(own + ".");
    }

    public static Plan plan(String text, List<Candidate> candidates) {
        return plan(text, candidates, 0);
    }

    /** 网页给的上限（大于 0 时所有类型都用它，最多 {@link #MAX_GIVEN_BYTES}）；0 是旧网页，按类型用以前的上限 */
    public static long limitFor(String type, long given) {
        return given > 0 ? Math.min(given, MAX_GIVEN_BYTES) : maxBytesFor(type);
    }

    public static Plan plan(String text, List<Candidate> candidates, long given) {
        String trimmed = text == null || text.trim().isEmpty() ? null : text;
        List<Candidate> files = new ArrayList<>();
        List<String> tooLarge = new ArrayList<>();
        int ignored = 0;
        for (Candidate c : candidates) {
            if (c.size > limitFor(c.type, given)) {
                tooLarge.add(c.name);
            } else if (files.size() >= MAX_FILES) {
                ignored++;
            } else {
                files.add(c);
            }
        }
        return new Plan(trimmed, files, tooLarge, ignored);
    }
}
