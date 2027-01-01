package app.chat.identity.internal;

import app.chat.identity.Department;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

/** 账号接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class Dtos {

    private Dtos() {
    }

    /**
     * 真名里不能有控制字符（换行、制表符、NEL 等 Cc 类）、Unicode 的分行和分段符，以及改变文字方向的字符
     * （U+202A–U+202E、U+2066–U+2069）：真名会写进邮件和通知，不能让它多出一行，也不能让后面的字倒过来显示。
     * 管理员添加员工、改名都用这条。
     */
    static final String NO_CONTROL_CHARS = "[^\\p{Cc}\\p{Zl}\\p{Zp}\\x{202A}-\\x{202E}\\x{2066}-\\x{2069}]*";

    /**
     * 新密码的规则：6–128 字（长度由 @Size 管），至少有一个大写和一个小写英文字母（这条正则管）。
     * 设密码链接、重设密码、自己改密码都用这条；前端 auth/passwordRule.ts 照着同样的规则检查。
     * 不符合时字段错误码是 invalid（长度不够是 length）。
     */
    static final String PASSWORD_RULE = "(?s)(?=.*[a-z])(?=.*[A-Z]).*";

    /** 电话：最多 32 个字符（长度由 @Size 管），只能有数字、空格和 + - ( )。前端 profile/phone.ts 照着同样的规则检查。 */
    static final String PHONE_RULE = "[0-9 +()\\-]*";

    /** 去掉前后空格；null 还是 null（不改），剩下空字符串的留着（清空）。 */
    static String strip(String value) {
        return value == null ? null : value.strip();
    }

    /** 存进库之前：空字符串当没填（null）。 */
    static String emptyToNull(String value) {
        return value == null || value.isEmpty() ? null : value;
    }

    /**
     * 用邮箱登录（大小写、前后空格不算）。不查邮箱格式：写错了就和密码不对一样是 401。
     * 密码最长 128 字（设密码时就是这个上限）：太长的直接 400，不拿去算 Argon2。toString 不带密码。
     */
    record LoginRequest(@NotBlank @Size(max = 254) String email, @NotBlank @Size(max = 128) String password) {

        @Override
        public String toString() {
            return "LoginRequest[]";
        }
    }

    /** 忘记密码：填登录用的邮箱。 */
    record ForgotPasswordRequest(@NotBlank @Size(max = 254) String email) {
    }

    /** 用重设链接设新密码。toString 不带令牌和密码，免得不小心打进日志。 */
    record ResetPasswordRequest(@NotBlank String token,
                                @NotBlank @Size(min = 6, max = 128) @Pattern(regexp = PASSWORD_RULE) String password) {

        @Override
        public String toString() {
            return "ResetPasswordRequest[]";
        }
    }

    record ChangePasswordRequest(@NotBlank String currentPassword,
                                 @NotBlank @Size(min = 6, max = 128) @Pattern(regexp = PASSWORD_RULE) String newPassword) {
    }

    /** 用临时密码登录以后设自己的密码。规则见 PASSWORD_RULE。toString 不带密码。 */
    record InitialPasswordRequest(
        @NotBlank @Size(min = 6, max = 128) @Pattern(regexp = PASSWORD_RULE) String newPassword) {

        @Override
        public String toString() {
            return "InitialPasswordRequest[]";
        }
    }

    /** 打开设密码链接时先查它还有没有效（不会用掉它）。toString 不带令牌。 */
    record SetPasswordCheckRequest(@NotBlank @Size(max = 128) String token) {

        @Override
        public String toString() {
            return "SetPasswordCheckRequest[]";
        }
    }

    /** 设密码链接还有效：页面上称呼他的真名。 */
    record SetPasswordLink(String displayName) {
    }

    /** 用设密码链接设密码，成功后直接登录。密码规则见 PASSWORD_RULE。toString 不带令牌和密码。 */
    record SetPasswordRequest(@NotBlank @Size(max = 128) String token,
                              @NotBlank @Size(min = 6, max = 128) @Pattern(regexp = PASSWORD_RULE) String password) {

        @Override
        public String toString() {
            return "SetPasswordRequest[]";
        }
    }

    /**
     * 自己能改语言、深浅色、聊天背景和电话；不传的不改，电话传空字符串是清空。
     * 请求里多出来的字段（比如 displayName、部门：只有管理员能改）不管。
     */
    record UpdateMeRequest(
        @Pattern(regexp = "zh-CN|en") String locale,
        @Pattern(regexp = "system|dark|light") String theme,
        @Pattern(regexp = "none|doodle|stars|photo") String wallpaper,
        @Size(max = 32) @Pattern(regexp = PHONE_RULE) String phone) {

        UpdateMeRequest {
            phone = strip(phone);
        }
    }

    record ConsentRequest(@NotBlank String policyVersion) {
    }

    record PolicyResponse(String version) {
    }

    /**
     * 当前登录的人。email 也是登录用的；companyName 是他所在公司的名字；
     * role 是 superadmin（公司管理员，只管自己公司，值的名字是以前留下的）或 employee。avatarUrl 是头像照片的地址，没有照片时为空。
     * department 是主部门（中英文名，管理员定），departments 是所有部门（主部门在第一个），phone 自己填；没填时为空。
     * mustChangePassword 为真表示还在用管理员发的临时密码，先换成自己的密码才能用别的功能。
     * platformAdmin 为真是超级管理员：能开公司、停用公司、管各家公司的管理员（ADR-0025），和 role 无关。
     * wallpaper 是选的聊天背景，没选过时为空（前端用默认那套），photo 是自己上传的图片；
     * wallpaperUrl 是那张图片的地址，没在用也给（好换回来），没有图片时为空。
     */
    record Me(UUID id, String email, String displayName, String locale, String theme, boolean policyAccepted,
              String companyName, String role, String avatarUrl,
              Department department, List<Department> departments, String phone, boolean mustChangePassword, boolean platformAdmin, String coverUrl,
              String wallpaper, String wallpaperUrl) {
    }

    /** 换了封面以后的新地址。 */
    record Cover(String coverUrl) {
    }

    /** 换了头像以后的新地址。 */
    record Avatar(String avatarUrl) {
    }
}
