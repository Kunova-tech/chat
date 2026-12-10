package app.chat.identity.internal;

import app.chat.identity.Department;
import java.time.Instant;
import java.util.UUID;

/**
 * users 表的一行。username 是以前「用户名@公司ID」登录时留下的，现在用邮箱登录，新代码不再用（老账号可能还有值）；
 * companyRole 为空或 superadmin（管理员）；mustChangePassword、tempPasswordExpiresAt 是临时密码时留下的字段，新代码不再用。
 * platformAdmin 是超级管理员（开公司、停用公司、管各家公司的管理员，ADR-0025），只由启动时的 PLATFORM_ADMIN_EMAIL 指定。
 * shareReadReceipts 是「发送已读回执」的开关（默认开）。
 * avatarKey 是头像照片的文件名（AvatarStorage 里，带版本号），没有照片时为空。
 * department、phone 是资料卡上的部门、电话，没填时为空。
 */
record UserRow(
    UUID id,
    UUID companyId,
    String email,
    Instant emailVerifiedAt,
    String passwordHash,
    String displayName,
    String locale,
    String theme,
    String username,
    AccountStatus status,
    String companyRole,
    boolean mustChangePassword,
    Instant tempPasswordExpiresAt,
    Instant lastSignInAt,
    Instant createdAt,
    String avatarKey,
    boolean shareReadReceipts,
    Department department,
    String phone,
    boolean platformAdmin) {

    boolean verified() {
        return emailVerifiedAt != null;
    }

    boolean superadmin() {
        return "superadmin".equals(companyRole);
    }
}
