package app.chat.shared.mail;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** 邮件对象被打进日志时不能带出正文（里面有临时密码），也不写收件人邮箱。 */
class MailMessageTests {

    @Test
    void toStringHidesBodyAndRecipient() {
        var mail = new MailMessage("someone@example.test", "你的登录信息", "临时密码：Abc23456789x",
            "<p>临时密码：Abc23456789x</p>");

        var printed = mail.toString();

        assertThat(printed).contains("你的登录信息").contains("recipients=1");
        assertThat(printed).doesNotContain("Abc23456789x").doesNotContain("someone@example.test");
    }
}
