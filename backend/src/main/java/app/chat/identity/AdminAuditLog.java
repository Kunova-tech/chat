package app.chat.identity;

import java.util.UUID;

/**
 * 管理员做的管理操作记录（admin_actions）。别的模块的管理动作（比如团队）通过它记下来，不要直接写表。
 * 只记谁、对谁（或哪个团队）、做了什么，不记任何消息内容。
 */
public interface AdminAuditLog {

    /**
     * 记一条团队管理操作。action 是 team_create、team_rename、team_delete、team_add_member、team_remove_member、
     * team_change_role 之一；targetUserId 是被操作的成员（建、改名、删团队时为空）。
     */
    void recordTeamAction(UUID actorId, UUID teamId, UUID targetUserId, String action);
}
