package app.chat.identity.internal;

import app.chat.shared.mail.MailMessage;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 管理员操作发出的账号邮件：登录信息（邮箱 + 临时密码）、改邮箱时发给旧邮箱的通知。
 * 登录信息邮件不分账号语言，中英文各写一段（中文在上）；改邮箱的通知按账号的语言出中文或英文。
 * 纯文本里一行一项（「临时密码：…」），HTML 用 AuthEmails.build 的统一样式。
 * 临时密码只出现在邮件里，这里也不记日志。设密码、重设密码的链接邮件在 AuthEmails。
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
     * 管理员添加员工、重发临时密码、给还没换过密码的人改邮箱时发的登录信息：登录邮箱、临时密码、登录地址。
     * 临时密码 72 小时内有效（TempPasswords.TTL），第一次登录要换成自己的密码。
     */
    MailMessage credentials(UserRow user, String tempPassword) {
        return credentials(user, tempPassword, null);
    }

    /**
     * 同上；companyName 不为空时是超级管理员在「公司」页给某家公司开的管理员（ADR-0025），开头写明是哪家公司的管理员。
     */
    MailMessage credentials(UserRow user, String tempPassword, String companyName) {
        var login = loginUrl();
        var zhIntro = companyName == null ? "你的 Chat 账号已经开通，请用下面的邮箱和临时密码登录。"
            : "你已被设为「" + companyName + "」在 Chat 上的管理员，请用下面的邮箱和临时密码登录。";
        var enIntro = companyName == null
            ? "Your Chat account is ready. Sign in with your email and the temporary password below."
            : "You're now an admin of " + companyName
                + " on Chat. Sign in with your email and the temporary password below.";
        // 不看账号的语言：同一封信，中文在上、英文在下。临时密码在两段里写得一模一样，
        // 测试和 e2e 按「临时密码：」或「Temporary password: 」取，取到哪一段都是它
        var lines = """
            %4$s

            邮箱：%1$s
            临时密码：%2$s
            登录地址：%3$s
            临时密码 72 小时内有效，第一次登录要改成你自己的密码。

            ----------

            %5$s

            Email: %1$s
            Temporary password: %2$s
            Sign-in page: %3$s
            The temporary password works for 72 hours.
            You'll choose your own password the first time you sign in.""".formatted(user.email(), tempPassword,
            login, zhIntro, enIntro);
        return message(user.email(), "你的 Chat 登录信息 / Your Chat sign-in details",
            user.displayName() + "，你好 / Hi " + user.displayName() + ",", lines, "去登录 / Sign in", login,
            "临时密码过期了？请管理员重新发一个。\nTemporary password expired? Ask your admin to send a new one.");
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
