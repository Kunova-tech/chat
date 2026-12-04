package app.chat.identity.internal;

import app.chat.shared.security.ActiveAccounts;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** 每个已登录的请求都来问：账号能用、公司也没停用（按主键查一行，连公司表）。 */
@Component
class ActiveAccountCheck implements ActiveAccounts {

    private final UserRepository users;

    ActiveAccountCheck(UserRepository users) {
        this.users = users;
    }

    @Override
    public boolean isActive(UUID userId) {
        return users.isActive(userId);
    }
}
