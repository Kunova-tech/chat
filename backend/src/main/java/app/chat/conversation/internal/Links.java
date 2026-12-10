package app.chat.conversation.internal;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 从消息正文里找网址（会话的「链接」分页用）。只认 http:// 和 https:// 开头的；
 * 碰到空白、引号、尖括号和中文标点就算结束，末尾的英文标点（句号、逗号、右括号这些）不算网址的一部分。
 * 同一条消息里重复的网址只留一个
 */
final class Links {

    private Links() {
    }

    static final int MAX_LENGTH = 2000;

    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"'`，。！？、；：（）「」『』《》【】]+",
        Pattern.CASE_INSENSITIVE);
    private static final String TRAILING = ".,;:!?)]}*_~";

    static List<String> find(String body) {
        if (body == null || body.isEmpty()) {
            return List.of();
        }
        var found = new LinkedHashSet<String>();
        var m = URL.matcher(body);
        while (m.find()) {
            var url = m.group();
            int end = url.length();
            while (end > 0 && TRAILING.indexOf(url.charAt(end - 1)) >= 0) {
                // 右括号成对时是网址的一部分（维基百科那种 …_(disambiguation)）
                if (url.charAt(end - 1) == ')' && count(url, '(', end) >= count(url, ')', end)) {
                    break;
                }
                end--;
            }
            url = url.substring(0, end);
            // 只有 https:// 没有主机名的不算
            if (url.length() > url.indexOf("://") + 3 && url.length() <= MAX_LENGTH) {
                found.add(url);
            }
        }
        return new ArrayList<>(found);
    }

    private static int count(String s, char c, int end) {
        int n = 0;
        for (int i = 0; i < end; i++) {
            if (s.charAt(i) == c) {
                n++;
            }
        }
        return n;
    }
}
