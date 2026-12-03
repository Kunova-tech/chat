package app.chat.team;

import java.util.Locale;

/** 团队里的角色。JSON 和数据库里都用小写：admin / member / guest。 */
public enum Role {
    ADMIN, MEMBER, GUEST;

    public String value() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static Role parse(String value) {
        return valueOf(value.toUpperCase(Locale.ROOT));
    }
}
