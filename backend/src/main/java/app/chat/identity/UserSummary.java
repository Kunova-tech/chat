package app.chat.identity;

import java.util.UUID;

/**
 * 别的模块能看到的账号信息。companyId 是账号属于的公司，团队模块用它挡住跨公司的邀请。
 * avatarUrl 是头像照片的地址（/api/users/{id}/avatar/{版本}），没有照片时为 null。
 * coverUrl 是个人资料页封面照片的地址（/api/users/{id}/cover/{版本}），没有封面时为 null。
 * department 是部门（中英文名，ADR-0026），phone 是电话，没填时为 null（给别人看之前，停用的人要去掉电话）。
 */
public record UserSummary(UUID id, String displayName, String email, String locale, UUID companyId,
                          String avatarUrl, Department department, String phone, String coverUrl) {
}
