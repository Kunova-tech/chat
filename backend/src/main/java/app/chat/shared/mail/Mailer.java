package app.chat.shared.mail;

/** 发邮件。正式和本地走 SMTP（本地是 Mailpit），测试里换成记录下来的假实现。 */
public interface Mailer {

    /** 发一封邮件，发出去了返回 true；发送失败返回 false（只记异常类名，不抛出去）。 */
    boolean deliver(MailMessage message);

    /** 发一封邮件，不关心有没有发出去。 */
    default void send(MailMessage message) {
        deliver(message);
    }
}
