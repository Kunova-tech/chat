package app.chat.identity;

import java.util.UUID;

/**
 * 别的模块能看到的账号信息。companyId 是账号属于的公司，团队模块用它挡住跨公司的邀请。
 * avatarUrl 是头像照片的地址（/api/users/{id}/avatar/{版本}），没有照片时为 null。
 */
public record UserSummary(UUID id, String displayName, String email, String locale, UUID companyId,
                          String avatarUrl) {
}
