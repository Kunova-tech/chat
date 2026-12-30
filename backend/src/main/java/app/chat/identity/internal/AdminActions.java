package app.chat.identity.internal;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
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
 * add_company_admin、send_temp_password；永久删除公司时那家的记录都删了，所以 delete_company 记在超级管理员自己的公司下；
 * 部门跟着 AIOS（ADR-0042，没有对谁）：aios_link_start（开始，或者改了对照表）、aios_link_stop；
 * 启动时建第一个管理员（AdminBootstrap，操作人记他自己）：bootstrap_platform_admin（名字是以前留下的）、bootstrap_reissue、
 * bootstrap_mail_sent（设密码链接发出去了）。
 * 团队管理（JdbcAdminAuditLog 写，team_id 列记团队）：team_create、team_rename、team_delete、team_add_member、
 * team_remove_member、team_change_role。
 * 管理后台员工详情的「最近动态」（forTarget）只给看 SHOWN 里的几种。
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

    /** 「最近动态」里给管理员看的几种（建公司、启动时这些不是对员工做的，不放） */
    static final List<String> SHOWN = List.of(
        "add_employee", "rename", "edit_profile", "change_email", "send_password_link", "send_temp_password",
        "disable", "enable", "grant_superadmin", "revoke_superadmin", "grant_platform_admin", "revoke_platform_admin",
        "delete_avatar", "sign_out_everywhere", "add_company_admin", "team_add_member", "team_remove_member", "team_change_role");

    /** 一条动态：做了什么、什么时候、谁做的（名字现查，删了的人是 Deleted user）、哪个团队（团队操作才有） */
    record Entry(String action, Instant at, UUID actorId, String actorName, UUID teamId) {
    }

    /** 对这个人做过的事，新的在前，最多 limit 条；只看这家公司记下的 */
    List<Entry> forTarget(UUID companyId, UUID targetUserId, int limit) {
        return jdbc.sql("""
                SELECT a.action, a.created_at, a.actor_id, u.display_name, a.team_id
                FROM admin_actions a JOIN users u ON u.id = a.actor_id
                WHERE a.target_user_id = :target AND a.company_id = :company AND a.action IN (:shown)
                ORDER BY a.id DESC
                LIMIT :limit
                """)
            .param("target", targetUserId)
            .param("company", companyId)
            .param("shown", SHOWN)
            .param("limit", limit)
            .query((rs, i) -> new Entry(rs.getString(1), rs.getTimestamp(2).toInstant(), rs.getObject(3, UUID.class),
                rs.getString(4), rs.getObject(5, UUID.class)))
            .list();
    }

    /** 永久删除公司：这家公司的记录，和这些人做过、被做过的记录（不然账号删不掉）。 */
    void deleteForCompany(UUID companyId, Collection<UUID> userIds) {
        jdbc.sql("""
                DELETE FROM admin_actions
                WHERE company_id = :company OR actor_id = ANY(:users) OR target_user_id = ANY(:users)
                """)
            .param("company", companyId)
            .param("users", userIds.toArray(UUID[]::new))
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
