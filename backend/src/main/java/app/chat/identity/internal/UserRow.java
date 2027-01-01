package app.chat.identity.internal;

import app.chat.identity.Department;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * users 表的一行。username 是以前「用户名@公司ID」登录时留下的，现在用邮箱登录，新代码不再用（老账号可能还有值）；
 * companyRole 为空或 superadmin（管理员）；mustChangePassword、tempPasswordExpiresAt 是临时密码时留下的字段，新代码不再用。
 * platformAdmin 是超级管理员（开公司、停用公司、管各家公司的管理员，ADR-0025），只由启动时的 PLATFORM_ADMIN_EMAIL 指定。
 * avatarKey 是头像照片的文件名（AvatarStorage 里，带版本号），没有照片时为空。
 * department 是主部门，departments 是他在的所有部门（主部门在第一个，可以是空的），phone 是电话，没填时为空。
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
    Department department,
    List<Department> departments,
    String phone,
    boolean platformAdmin,
    /** 个人资料页的封面照片文件名（V67），没有是 null */
    String coverKey,
    /** 选的聊天背景（V77），没选过是 null */
    String wallpaper,
    /** 自己上传的背景图片文件名（V79），没有是 null；wallpaper 是 photo 时才在用 */
    String wallpaperKey
) {

    boolean verified() {
        return emailVerifiedAt != null;
    }

    boolean superadmin() {
        return "superadmin".equals(companyRole);
    }
}
