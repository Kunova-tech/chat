package app.chat.shared.mail;

/** 发邮件。正式和本地走 SMTP（本地是 Mailpit），测试里换成记录下来的假实现。 */
public interface Mailer {

    void send(MailMessage message);
}
