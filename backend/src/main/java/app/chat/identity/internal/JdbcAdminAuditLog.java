package app.chat.identity.internal;

import app.chat.identity.AdminAuditLog;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** 把团队管理操作写进 admin_actions（和操作人在同一家公司）。在调用方的事务里写，团队操作回滚记录也回滚。 */
@Component
class JdbcAdminAuditLog implements AdminAuditLog {

    private final JdbcClient jdbc;

    JdbcAdminAuditLog(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void recordTeamAction(UUID actorId, UUID teamId, UUID targetUserId, String action) {
        jdbc.sql("""
                INSERT INTO admin_actions (company_id, actor_id, target_user_id, team_id, action)
                SELECT company_id, id, :target, :team, :action FROM users WHERE id = :actor
                """)
            .param("actor", actorId)
            .param("target", targetUserId)
            .param("team", teamId)
            .param("action", action)
            .update();
    }
}
