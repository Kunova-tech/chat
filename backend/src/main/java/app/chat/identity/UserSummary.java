package app.chat.identity;

import java.util.UUID;

/**
 * 别的模块能看到的账号信息。companyId 是账号属于的公司，团队模块用它挡住跨公司的邀请。
 * avatarUrl 是头像照片的地址（/api/users/{id}/avatar/{版本}），没有照片时为 null。
 * department、jobTitle、phone 是资料卡上的部门、职位、电话，没填时为 null（给别人看之前，停用的人要去掉电话）。
 */
public record UserSummary(UUID id, String displayName, String email, String locale, UUID companyId,
                          String avatarUrl, String department, String jobTitle, String phone) {
}
