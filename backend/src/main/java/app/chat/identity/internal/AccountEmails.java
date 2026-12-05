package app.chat.identity.internal;

import app.chat.shared.mail.MailMessage;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 管理员操作发出的账号通知（现在只有改邮箱时发给旧邮箱的那一封）。
 * 按账号的语言出中文或英文；纯文本里一行一项（「登录地址：…」），HTML 用 AuthEmails.build 的统一样式。
 * 设密码、重设密码的链接邮件在 AuthEmails。
 */
@Component
class AccountEmails {

    private final String publicUrl;

    AccountEmails(@Value("${chat.public-url}") String publicUrl) {
        this.publicUrl = publicUrl.replaceAll("/+$", "");
    }

    private String loginUrl() {
        return publicUrl + "/login";
    }

    /** 语言以 en 开头出英文，其余出中文。 */
    private static boolean english(String locale) {
        return locale != null && locale.startsWith("en");
    }

    /**
     * 管理员改了登录邮箱：发给旧邮箱，正文写新邮箱。以后用新邮箱登录，密码不变；
     * 不是本人要改的，联系管理员。按账号的语言写。
     */
    MailMessage emailChanged(UserRow before, String newEmail) {
        var name = before.displayName();
        return english(before.locale())
            ? message(before.email(), "Your Chat sign-in email was changed", "Hi " + name + ",",
                "An admin changed your Chat sign-in email to " + newEmail
                    + ". Sign in with the new email from now on. Your password stays the same.",
                "Sign in", loginUrl(), "If you didn't ask for this, contact your admin.")
            : message(before.email(), "你的 Chat 登录邮箱改了", name + "，你好：",
                "管理员把你的 Chat 登录邮箱改成了 " + newEmail + "，以后用新邮箱登录，密码不变。",
                "去登录", loginUrl(), "不是你要改的，请联系管理员。");
    }

    /** HTML 用统一样式；纯文本自己拼，不重复登录地址。 */
    private static MailMessage message(String to, String subject, String greeting, String lines, String action,
                                       String link, String footer) {
        var styled = AuthEmails.build(to, subject, greeting, lines, action, link, footer);
        var text = greeting + "\n\n" + lines + "\n\n" + footer + "\n";
        return new MailMessage(to, subject, text, styled.html());
    }
}
