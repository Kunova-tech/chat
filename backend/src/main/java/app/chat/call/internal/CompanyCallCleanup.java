package app.chat.call.internal;

import app.chat.identity.UserEvents.CompanyDeleting;
import java.util.UUID;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * 超级管理员永久删除一家公司时（ADR-0025）：通话记录正常跟着会话级联删掉；
 * 这里把剩下的（正常没有）他们发起或参加过的通话删掉，账号才删得掉（这两列不级联）。
 */
@Component
class CompanyCallCleanup {

    private final JdbcClient jdbc;

    CompanyCallCleanup(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @EventListener
    void on(CompanyDeleting event) {
        var users = event.userIds().toArray(UUID[]::new);
        if (users.length == 0) {
            return;
        }
        jdbc.sql("DELETE FROM call_participants WHERE user_id = ANY(:users)").param("users", users).update();
        jdbc.sql("DELETE FROM calls WHERE started_by = ANY(:users)").param("users", users).update();
    }
}
