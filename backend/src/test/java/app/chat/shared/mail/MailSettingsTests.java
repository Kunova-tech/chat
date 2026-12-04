package app.chat.shared.mail;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;

/**
 * application.yml 里的 SMTP 设置真的传到了发信的客户端：本地默认不登录、不加密（Mailpit，STARTTLS 和 SSL 都关），
 * 连接、读、写都最多等 10 秒（邮件服务器卡住时批准、重发不会一直挂着）。
 */
class MailSettingsTests extends IntegrationTest {

    @Autowired
    JavaMailSender sender;

    @Test
    void smtpDefaultsAndTimeouts() {
        var props = ((JavaMailSenderImpl) sender).getJavaMailProperties();

        assertThat(props.getProperty("mail.smtp.auth")).isEqualTo("false");
        assertThat(props.getProperty("mail.smtp.starttls.enable")).isEqualTo("false");
        assertThat(props.getProperty("mail.smtp.starttls.required")).isEqualTo("false");
        // 465 端口要直接走 TLS：MAIL_SSL=true 时打开，本地默认关
        assertThat(props.getProperty("mail.smtp.ssl.enable")).isEqualTo("false");
        assertThat(props.getProperty("mail.smtp.connectiontimeout")).isEqualTo("10000");
        assertThat(props.getProperty("mail.smtp.timeout")).isEqualTo("10000");
        assertThat(props.getProperty("mail.smtp.writetimeout")).isEqualTo("10000");
    }
}
