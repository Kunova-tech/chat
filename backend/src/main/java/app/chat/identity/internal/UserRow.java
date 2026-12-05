package app.chat.identity.internal;

import java.time.Instant;
import java.util.UUID;

/**
 * users 表的一行。username 是登录名 @ 前面那段，老账号可能还没有；
 * companyRole 为空或 superadmin；mustChangePassword 为真表示还在用临时密码。
 * avatarKey 是头像照片的文件名（AvatarStorage 里，带版本号），没有照片时为空。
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
    boolean platformAdmin,
    boolean mustChangePassword,
    Instant tempPasswordExpiresAt,
    Instant lastSignInAt,
    Instant createdAt,
    String avatarKey) {

    boolean verified() {
        return emailVerifiedAt != null;
    }

    boolean superadmin() {
        return "superadmin".equals(companyRole);
    }
}
