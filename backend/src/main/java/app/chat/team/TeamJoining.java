package app.chat.team;

import java.util.UUID;

/**
 * 别的模块替管理员把人加进团队用（部门频道：进了部门就进那个频道所在的团队）。
 * 在调用方的事务里执行，和管理后台加成员一样记操作记录、发 MemberJoined；已经在团队里的什么都不做。
 */
public interface TeamJoining {

    /** 把这个人当普通成员加进团队；返回是不是真的加进去了。 */
    boolean joinAsMember(UUID teamId, UUID userId, UUID actorId);
}
