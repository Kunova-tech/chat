package app.chat.identity.internal;

import app.chat.shared.mail.MailMessage;
import app.chat.shared.mail.Mailer;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * 管理员触发的邮件（管理后台和启动时建第一个管理员）：添加员工、重发临时密码、发重设或设密码链接。
 * 先按收件人限流（每小时 5 封，不按管理员 IP），再发。返回发出去没有。
 * 要在事务外面调（事务提交以后）：事务回滚了就不会把一个没开通的账号的链接发出去。
 * 写邮件或发邮件出了意外的错，管理员的操作已经生效，只当作没发出去，
 * 日志只记异常类型（不记邮件内容和链接里的令牌，ADR-0011）。
 */
@Component
class AdminMail {

    private static final Logger log = LoggerFactory.getLogger(AdminMail.class);

    private final LoginThrottle throttle;
    private final Mailer mailer;

    AdminMail(LoginThrottle throttle, Mailer mailer) {
        this.throttle = throttle;
        this.mailer = mailer;
    }

    boolean sendIfAllowed(Supplier<MailMessage> message) {
        try {
            var mail = message.get();
            return throttle.allowRecipientMail(mail.to()) && mailer.deliver(mail);
        } catch (RuntimeException e) {
            log.warn("Admin mail failed: {}", e.getClass().getName());
            return false;
        }
    }
}
