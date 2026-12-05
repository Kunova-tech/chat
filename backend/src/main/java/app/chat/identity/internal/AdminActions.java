package app.chat.identity.internal;

import java.util.Collection;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 管理操作记录（admin_actions）：谁、什么时候、对谁、做了什么。只记，不显示。
 * action 取值：approve、reject、edit_application、resend_password、disable、enable、assign_username、rename、
 * grant_superadmin、revoke_superadmin、delete_avatar、create_company、disable_company、enable_company、edit_email；
 * 启动时建第一个平台管理员（PlatformBootstrap，操作人记他自己）：bootstrap_platform_admin、bootstrap_reissue、
 * bootstrap_mail_sent（登录信息发出去了）。
 */
@Repository
class AdminActions {

    private final JdbcClient jdbc;

    AdminActions(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** companyId 是被操作的公司（平台管理员的操作也记被操作的那家）；targetUserId 可以为空（比如建公司）。 */
    void record(UUID companyId, UUID actorId, UUID targetUserId, String action) {
        jdbc.sql("""
                INSERT INTO admin_actions (company_id, actor_id, target_user_id, action)
                VALUES (:company, :actor, :target, :action)
                """)
            .param("company", companyId)
            .param("actor", actorId)
            .param("target", targetUserId)
            .param("action", action)
            .update();
    }

    /** 对这个人做过的这几种操作里最近的一种，没有就是空。启动时判断第一个平台管理员的登录信息发出去没有。 */
    Optional<String> lastAction(UUID targetUserId, Collection<String> actions) {
        return jdbc.sql("""
                SELECT action FROM admin_actions WHERE target_user_id = :target AND action IN (:actions)
                ORDER BY id DESC LIMIT 1
                """)
            .param("target", targetUserId)
            .param("actions", actions)
            .query(String.class)
            .optional();
    }
}
