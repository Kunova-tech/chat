package app.chat.identity.internal;

import java.util.Collection;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 管理操作记录（admin_actions）：谁、什么时候、对谁、做了什么。只记，不显示。
 * action 取值：approve、reject、edit_application、send_password_link、disable、enable、rename、
 * grant_superadmin、revoke_superadmin、delete_avatar、add_employee、change_email；以前还有 resend_password（重发临时密码）、assign_username（补用户名）
 * 和以前平台后台的 edit_email，老记录里还在；
 * 「公司」页（超级管理员，ADR-0025，company_id 记被操作的公司）：create_company、disable_company、enable_company、
 * add_company_admin、send_temp_password；
 * 启动时建第一个管理员（AdminBootstrap，操作人记他自己）：bootstrap_platform_admin（名字是以前留下的）、bootstrap_reissue、
 * bootstrap_mail_sent（设密码链接发出去了）。
 * 团队管理（JdbcAdminAuditLog 写，team_id 列记团队）：team_create、team_rename、team_delete、team_add_member、
 * team_remove_member、team_change_role。
 */
@Repository
class AdminActions {

    private final JdbcClient jdbc;

    AdminActions(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** companyId 是被操作的公司（以前平台管理员的操作也记被操作的那家）；targetUserId 可以为空（比如建公司）。 */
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

    /** 对这个人做过的这几种操作里最近的一种，没有就是空。启动时判断第一个管理员的设密码链接发出去没有。 */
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
