package app.chat.identity.internal;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

/**
 * AIOS 的部门在 chat 里叫什么（ADR-0042）。AIOS 只要求同一个上级下面不重名，chat 要整家公司不重名、最多 64 字：
 * 集团下面那几家公司的部门前面写上是哪一家「Lakeside · Kitchen」；
 * 重名的后面加上级部门的名字「Support (IT Department)」；和只在 chat 有的部门重名的加「(AIOS)」；再重就加数字。
 * 按 AIOS 的编号从小到大起名，同一份名单每次起的都一样。
 */
final class AiosNames {

    static final int MAX = 64;
    private static final int MAX_SUFFIX = 32;
    private static final String JOIN = " · ";
    /** 部门名字很长时，公司名最少留这么多字 */
    private static final int MIN_COMPANY = 16;

    private AiosNames() {
    }

    /** 一个部门该叫的名字：集团下面公司的前面写上公司名（太长先截公司名），集团自己的就是它的名字。 */
    static String full(AiosClient.Department department) {
        return cut(whole(department), MAX);
    }

    private static String whole(AiosClient.Department department) {
        var name = tidy(department.name());
        if (department.company() == null) {
            return name;
        }
        var room = Math.max(MIN_COMPANY, MAX - JOIN.length() - name.length());
        return cut(tidy(department.company()), room) + JOIN + name;
    }

    /** 去掉控制字符和多余的空格，截到 64 字。 */
    static String clean(String name) {
        return cut(tidy(name), MAX);
    }

    static String key(String name) {
        return name.toLowerCase(Locale.ROOT);
    }

    /** AIOS 编号 → chat 里的名字。takenFor：给这个部门起名时不能用的名字（key 过的）。 */
    static Map<String, String> assign(List<AiosClient.Department> departments, Function<String, Set<String>> takenFor) {
        var names = new HashMap<String, String>();
        var plain = new HashMap<String, String>();
        var count = new HashMap<String, Integer>();
        for (var d : departments) {
            names.put(d.id(), whole(d));
            plain.put(d.id(), tidy(d.name()));
            count.merge(key(full(d)), 1, Integer::sum);
        }
        var result = new LinkedHashMap<String, String>();
        var used = new HashSet<String>();
        for (var d : departments.stream().sorted(Comparator.comparing(AiosClient.Department::id)).toList()) {
            var name = names.get(d.id());
            var parent = d.parentId() == null ? null : plain.get(d.parentId());
            var taken = takenFor.apply(d.id());
            var options = new ArrayList<String>();
            if (parent == null || count.get(key(clean(name))) == 1) {
                options.add(clean(name));
            }
            if (parent != null) {
                options.add(with(name, " (" + cut(parent, MAX_SUFFIX - 3) + ")"));
            }
            options.add(with(name, " (AIOS)"));
            var chosen = options.stream().filter(o -> !taken.contains(key(o)) && !used.contains(key(o))).findFirst()
                .orElse(null);
            for (int n = 2; chosen == null; n++) {
                var option = with(name, " " + n);
                chosen = taken.contains(key(option)) || used.contains(key(option)) ? null : option;
            }
            used.add(key(chosen));
            result.put(d.id(), chosen);
        }
        return result;
    }

    private static String with(String name, String suffix) {
        return cut(name, MAX - suffix.length()) + suffix;
    }

    private static String tidy(String name) {
        var text = name.replaceAll("[\\p{Cc}\\p{Zl}\\p{Zp}\\x{202A}-\\x{202E}\\x{2066}-\\x{2069}\\s]+", " ").strip();
        return text.isEmpty() ? "?" : text;
    }

    /** 截短，不把一个表情这类两格的字切成一半。 */
    private static String cut(String text, int max) {
        if (text.length() <= max) {
            return text;
        }
        int end = Character.isHighSurrogate(text.charAt(max - 1)) ? max - 1 : max;
        return text.substring(0, end).strip();
    }
}
