package app.chat.identity.internal;

import app.chat.shared.mail.MailMessage;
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

    /**
     * 出一封统一样式的邮件。body 里可以有换行：HTML 里每行先转义再用 <br> 连起来
     * （Outlook 不认 white-space: pre-line，靠它换行的话用户名、临时密码、过期时间会挤成一行）。
     */
    static MailMessage build(String to, String subject, String greeting, String body,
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
            """.formatted(esc(greeting), lines(body), esc(link), esc(action), esc(footer));
        return new MailMessage(to, subject, text, html);
    }

    /** 每行分别转义，再用 <br> 连起来。 */
    static String lines(String body) {
        return String.join("<br>", body.lines().map(AuthEmails::esc).toList());
    }

    private static String esc(String value) {
        return HtmlUtils.htmlEscape(value);
    }
}
