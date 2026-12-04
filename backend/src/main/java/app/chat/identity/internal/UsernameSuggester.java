package app.chat.identity.internal;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * 按真名给新人建议用户名（登录名 @ 前面那段）。
 * 取每个英文单词的首字母（HONG MING SOON → hms），只有一个单词就用整个单词（Ali → ali）。
 * 空格、连字符、撇号都算单词之间的分隔；不是英文字母的字去掉（带音标的字母先去掉音标，José → jose）。
 * 没有英文字母、或者凑不够 2 个字母，就不给建议，让超级管理员自己填。
 */
@Component
class UsernameSuggester {

    static final int MAX_LENGTH = 20;

    private static final Pattern VALID = Pattern.compile("[a-z0-9]{2,20}");
    /** 单词之间的分隔：空白、连字符、直的和弯的撇号。 */
    private static final Pattern SEPARATORS = Pattern.compile("[\\s\\-'’]+");
    private static final Pattern NOT_LETTER = Pattern.compile("[^a-z]");
    private static final Pattern MARKS = Pattern.compile("\\p{M}");

    private final UserRepository users;

    UsernameSuggester(UserRepository users) {
        this.users = users;
    }

    /** 不管有没有被占用，按规则得出的用户名。 */
    static Optional<String> base(String realName) {
        if (realName == null) {
            return Optional.empty();
        }
        var plain = MARKS.matcher(Normalizer.normalize(realName, Normalizer.Form.NFD)).replaceAll("");
        var words = new ArrayList<String>();
        for (var part : SEPARATORS.split(plain.toLowerCase(Locale.ROOT))) {
            var word = NOT_LETTER.matcher(part).replaceAll("");
            if (!word.isEmpty()) {
                words.add(word);
            }
        }
        String name;
        if (words.size() == 1) {
            name = words.getFirst();
        } else {
            var initials = new StringBuilder();
            words.forEach(word -> initials.append(word.charAt(0)));
            name = initials.toString();
        }
        if (name.length() > MAX_LENGTH) {
            name = name.substring(0, MAX_LENGTH);
        }
        return name.length() < 2 ? Optional.empty() : Optional.of(name);
    }

    /** 本公司没人用的建议：hms 被占就试 hms2、hms3……总长不超过 20 字（太长就截掉前面那段的尾巴）。 */
    Optional<String> suggest(UUID companyId, String realName) {
        return base(realName).map(base -> {
            if (!users.usernameTaken(companyId, base)) {
                return base;
            }
            for (int n = 2; ; n++) {
                var suffix = Integer.toString(n);
                var head = base.length() + suffix.length() > MAX_LENGTH
                    ? base.substring(0, MAX_LENGTH - suffix.length())
                    : base;
                var candidate = head + suffix;
                if (!users.usernameTaken(companyId, candidate)) {
                    return candidate;
                }
            }
        });
    }

    /** 用户名合不合格：2–20 个小写英文字母或数字。 */
    static boolean valid(String username) {
        return username != null && VALID.matcher(username).matches();
    }
}
