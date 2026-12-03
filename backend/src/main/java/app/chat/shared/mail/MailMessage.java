package app.chat.shared.mail;

/** 一封邮件：同时带纯文本和 HTML 两个版本。 */
public record MailMessage(String to, String subject, String text, String html) {
}
