package app.chat.identity;

import java.util.UUID;

/** 别的模块能看到的账号信息。companyId 是账号属于的公司，团队模块用它挡住跨公司的邀请。 */
public record UserSummary(UUID id, String displayName, String email, String locale, UUID companyId) {
}
