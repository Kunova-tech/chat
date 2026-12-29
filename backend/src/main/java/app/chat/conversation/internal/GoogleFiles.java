package app.chat.conversation.internal;

import java.net.URI;
import java.util.regex.Pattern;

/**
 * 认出 Google 表格、文档、幻灯片的网址。没开放给「知道链接的人」的文件，Google 只给登录页：
 * 卡片照样有，只是没有名字。前端 googleFile.ts 用同样的规则（还要分是哪一种），两边一起改
 */
final class GoogleFiles {

    private static final Pattern PATH =
        Pattern.compile("(/a/[^/]+)?/(spreadsheets|document|presentation)(/u/\\d+)?/d/[^/]+.*");

    private GoogleFiles() {
    }

    static boolean isFile(URI uri) {
        return "docs.google.com".equalsIgnoreCase(uri.getHost()) && uri.getPath() != null
            && PATH.matcher(uri.getPath()).matches();
    }

    /** Google 的登录页 */
    static boolean isSignIn(URI uri) {
        return "accounts.google.com".equalsIgnoreCase(uri.getHost());
    }
}
