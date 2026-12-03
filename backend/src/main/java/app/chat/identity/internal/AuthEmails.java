package app.chat.identity.internal;

import app.chat.shared.mail.MailMessage;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

/** 账号相关的邮件，按用户语言出中文或英文。 */
@Component
class AuthEmails {

    private final String publicUrl;

    AuthEmails(@Value("${chat.public-url}") String publicUrl) {
        this.publicUrl = publicUrl.replaceAll("/+$", "");
    }

    /** next：验证后要去的页面（只会是邀请链接），换了设备或浏览器打开邮件也能接着加入团队 */
    MailMessage verify(String to, String name, String locale, String token, String next) {
        var link = publicUrl + "/verify-email?token=" + token
            + (next == null ? "" : "&next=" + URLEncoder.encode(next, StandardCharsets.UTF_8));
        return zh(locale)
            ? build(to, "验证你的邮箱", name + "，你好：",
                "点下面的按钮验证邮箱，完成注册。链接 24 小时内有效。", "验证邮箱", link,
                "如果不是你注册的，忽略这封邮件即可。")
            : build(to, "Verify your email", "Hi " + name + ",",
                "Confirm your email address to finish signing up. The link works for 24 hours.",
                "Verify email", link, "If you didn't sign up, you can ignore this email.");
    }

    MailMessage alreadyRegistered(String to, String name, String locale) {
        var link = publicUrl + "/forgot-password";
        return zh(locale)
            ? build(to, "你已经有账号了", name + "，你好：",
                "有人用这个邮箱注册，但它已经有账号。如果是你，直接登录；忘记密码可以重设。",
                "重设密码", link, "如果不是你，忽略这封邮件即可，你的账号没有变化。")
            : build(to, "You already have an account", "Hi " + name + ",",
                "Someone tried to sign up with this email, but it already has an account. "
                    + "If it was you, sign in, or reset your password.",
                "Reset password", link, "If it wasn't you, ignore this email. Nothing has changed.");
    }

    MailMessage resetPassword(String to, String name, String locale, String token) {
        var link = publicUrl + "/reset-password?token=" + token;
        return zh(locale)
            ? build(to, "重设密码", name + "，你好：",
                "点下面的按钮设置新密码。链接 1 小时内有效，设置后所有设备都会退出登录。", "设置新密码", link,
                "如果你没有申请重设密码，忽略这封邮件即可。")
            : build(to, "Reset your password", "Hi " + name + ",",
                "Choose a new password. The link works for 1 hour, and every device will be signed out.",
                "Choose new password", link, "If you didn't ask to reset your password, ignore this email.");
    }

    private static boolean zh(String locale) {
        return !"en".equals(locale);
    }

    private static MailMessage build(String to, String subject, String greeting, String body,
                                     String action, String link, String footer) {
        var text = greeting + "\n\n" + body + "\n\n" + link + "\n\n" + footer + "\n";
        var html = """
            <!doctype html>
            <html><body style="margin:0;padding:32px 16px;background:#0C1628;font-family:'DM Sans','Segoe UI','Microsoft YaHei',sans-serif;color:#F5F7FA">
              <div style="max-width:480px;margin:0 auto;background:#141E38;border-radius:22px;padding:32px">
                <p style="margin:0 0 16px;font-size:18px;font-weight:700">%s</p>
                <p style="margin:0 0 24px;font-size:15px;line-height:24px;color:#C9CEDB">%s</p>
                <a href="%s" style="display:inline-block;padding:12px 22px;border-radius:14px;background:#7A5CDE;color:#fff;text-decoration:none;font-weight:600">%s</a>
                <p style="margin:24px 0 0;font-size:13px;line-height:20px;color:#8C94A8">%s</p>
              </div>
            </body></html>
            """.formatted(esc(greeting), esc(body), esc(link), esc(action), esc(footer));
        return new MailMessage(to, subject, text, html);
    }

    private static String esc(String value) {
        return HtmlUtils.htmlEscape(value);
    }
}
