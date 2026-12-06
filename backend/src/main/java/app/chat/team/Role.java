package app.chat.team;

import java.util.Locale;

/** 团队里的角色。JSON 和数据库里都用小写：admin（界面叫「负责人」）/ member。 */
public enum Role {
    ADMIN, MEMBER;

    public String value() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static Role parse(String value) {
        return valueOf(value.toUpperCase(Locale.ROOT));
    }
}
