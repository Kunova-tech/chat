package app.chat.shared.mail;

/**
 * 一封邮件：同时带纯文本和 HTML 两个版本。
 * toString 只写收件人个数和标题：正文里可能有临时密码和重设密码链接，不能被顺手打进日志（ADR-0011）。
 */
public record MailMessage(String to, String subject, String text, String html) {

    @Override
    public String toString() {
        return "MailMessage[recipients=" + (to == null || to.isBlank() ? 0 : 1) + ", subject=" + subject + "]";
    }
}
