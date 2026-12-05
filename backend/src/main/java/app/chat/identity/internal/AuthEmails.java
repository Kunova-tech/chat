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

    /**
     * 设密码链接：批准申请、管理员点「发设置密码链接」、没设过密码的人点忘记密码时发。
     * 链接 72 小时有效、只能用一次（AccountService.SETUP_TTL）。邮件里不写密码。
     */
    MailMessage setPassword(String to, String name, String locale, String token) {
        var link = publicUrl + "/set-password?token=" + token;
        return zh(locale)
            ? build(to, "设置密码，开始用 Chat", name + "，你好：",
                "你的账号已经开通。点下面的按钮设置密码，设好就直接登录。\n链接 72 小时内有效，只能用一次。\n以后登录填这个邮箱："
                    + to,
                "设置密码", link, "链接过期了？在登录页点『忘记密码』再发一封。不认识这封邮件就忽略。")
            : build(to, "Set your password to start using Chat", "Hi " + name + ",",
                "Your account is ready. Choose a password with the button below and you'll be signed in right away.\n"
                    + "The link works for 72 hours and only once.\nFrom now on, sign in with this email: " + to,
                "Set password", link,
                "Link expired? Click \"Forgot password\" on the sign-in page to get a new one. "
                    + "If you don't recognize this email, ignore it.");
    }

    private static boolean zh(String locale) {
        return !"en".equals(locale);
    }

    /**
     * 出一封统一样式的邮件。body 里可以有换行：HTML 里每行先转义再用 <br> 连起来
     * （Outlook 不认 white-space: pre-line，靠它换行的话几行字会挤成一行）。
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
