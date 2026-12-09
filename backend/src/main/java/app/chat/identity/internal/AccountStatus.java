package app.chat.identity.internal;

/** 账号状态：等审核、能用、被拒、停用、被管理员删除（V45）。值和数据库 users.status 一样。 */
enum AccountStatus {
    pending, active, rejected, disabled, deleted
}
