package app.chat.identity.internal;

import app.chat.shared.mail.MailMessage;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 管理员操作发出的账号邮件：登录信息（用户名 + 临时密码）、补用户名通知。按账号的语言出中文或英文。
 * 纯文本里一行一项（「用户名：hms@kunzz」「临时密码：…」），HTML 用 AuthEmails.build 的统一样式。
 * 临时密码只出现在邮件里，这里也不记日志。
 */
@Component
class AccountEmails {

    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");

    private final String publicUrl;
    /** 邮件里的时间按这个时区写（chat.mail.zone，默认马来西亚时间），后面注明和 UTC 差几个小时。 */
    private final ZoneId zone;

    AccountEmails(@Value("${chat.public-url}") String publicUrl, @Value("${chat.mail.zone}") ZoneId zone) {
        this.publicUrl = publicUrl.replaceAll("/+$", "");
        this.zone = zone;
    }

    /** 批准、重发临时密码、指定超级管理员时发的登录信息。过期时间取 user.tempPasswordExpiresAt()（发完临时密码再读的那一行）。 */
    MailMessage credentials(UserRow user, String companyCode, String tempPassword) {
        var login = loginUrl();
        var username = user.username() + "@" + companyCode;
        var expires = user.tempPasswordExpiresAt() == null ? "" : time(user.tempPasswordExpiresAt());
        if (english(user.locale())) {
            var lines = """
                Your account is ready. Sign in with the username and temporary password below.

                Username: %s
                Temporary password: %s
                Sign-in page: %s
                Expires: %s (72 hours)
                You must choose a new password the first time you sign in.""".formatted(username, tempPassword, login,
                expires);
            return message(user.email(), "Your sign-in details", "Hi " + user.displayName() + ",", lines, "Sign in",
                login, "If you didn't apply to join, ignore this email.");
        }
        var lines = """
            你的账号已经开通，请用下面的用户名和临时密码登录。

            用户名：%s
            临时密码：%s
            登录地址：%s
            过期时间：%s（72 小时）
            第一次登录要改密码。""".formatted(username, tempPassword, login, expires);
        return message(user.email(), "你的登录信息", user.displayName() + "，你好：", lines, "去登录", login,
            "如果你没有申请加入，忽略这封邮件即可。");
    }

    /** 超级管理员给老账号补了用户名：告诉本人新的用户名，密码不变，以后只能用用户名登录。 */
    MailMessage usernameAssigned(UserRow user, String companyCode) {
        var login = loginUrl();
        var username = user.username() + "@" + companyCode;
        if (english(user.locale())) {
            var lines = """
                Your admin gave your account a username. From now on sign in with it; your email no longer works for \
                signing in. Your password stays the same.

                Username: %s
                Sign-in page: %s
                Changed at: %s""".formatted(username, login, time(Instant.now()));
            return message(user.email(), "Your new username", "Hi " + user.displayName() + ",", lines, "Sign in", login,
                "If you have questions, ask your admin.");
        }
        var lines = """
            管理员给你的账号设了用户名。以后请用用户名登录，邮箱不能再用来登录，密码不变。

            用户名：%s
            登录地址：%s
            设置时间：%s""".formatted(username, login, time(Instant.now()));
        return message(user.email(), "你的新用户名", user.displayName() + "，你好：", lines, "去登录", login,
            "有问题请联系管理员。");
    }

    /**
     * 平台管理员改了超级管理员的邮箱：通知旧邮箱。不带密码，也不写新邮箱（旧邮箱可能本来就填错了，是别人的）。
     * user 是改之前的那一行（email 还是旧的）。
     */
    MailMessage emailChanged(UserRow user, String companyName) {
        var login = loginUrl();
        if (english(user.locale())) {
            var lines = """
                The platform admin changed the email address of your %s account.
                This address will no longer receive its sign-in details.
                If you didn't expect this, contact the platform admin.""".formatted(companyName);
            return message(user.email(), "Your account email was changed", "Hi " + user.displayName() + ",", lines,
                "Open sign-in page", login, "This is an automatic notice; no reply is needed.");
        }
        var lines = """
            平台管理员改了你在「%s」的账号邮箱，这个邮箱以后收不到这个账号的登录信息。
            如果你没想到会这样，请联系平台管理员。""".formatted(companyName);
        return message(user.email(), "你的账号邮箱改了", user.displayName() + "，你好：", lines, "打开登录页", login,
            "这是自动发出的通知，不用回复。");
    }

    /** 邮件里的时间：2026-12-08 10:00 (UTC+8)。 */
    String time(Instant instant) {
        var local = instant.atZone(zone);
        return TIME.format(local) + " (" + offsetLabel(local.getOffset().getTotalSeconds()) + ")";
    }

    /** 和 UTC 差多少：UTC+8、UTC-3:30、UTC。 */
    static String offsetLabel(int totalSeconds) {
        if (totalSeconds == 0) {
            return "UTC";
        }
        var sign = totalSeconds < 0 ? "-" : "+";
        int abs = Math.abs(totalSeconds);
        int hours = abs / 3600;
        int minutes = abs % 3600 / 60;
        return "UTC" + sign + hours + (minutes == 0 ? "" : ":" + (minutes < 10 ? "0" : "") + minutes);
    }

    private String loginUrl() {
        return publicUrl + "/login";
    }

    /** 语言以 en 开头出英文，其余出中文。 */
    private static boolean english(String locale) {
        return locale != null && locale.startsWith("en");
    }

    /** HTML 用统一样式；纯文本自己拼，不重复登录地址。 */
    private static MailMessage message(String to, String subject, String greeting, String lines, String action,
                                       String link, String footer) {
        var styled = AuthEmails.build(to, subject, greeting, lines, action, link, footer);
        var text = greeting + "\n\n" + lines + "\n\n" + footer + "\n";
        return new MailMessage(to, subject, text, styled.html());
    }
}
