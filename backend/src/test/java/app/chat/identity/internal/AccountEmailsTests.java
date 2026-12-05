package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * 邮件的 HTML 版本：每行用 &lt;br&gt; 分开（Outlook 不认 white-space: pre-line，不然用户名、临时密码、过期时间挤成一行），
 * 每行里的内容照样转义。
 */
class AccountEmailsTests {

    private final AccountEmails emails = new AccountEmails("https://chat.example.test/", ZoneId.of("Asia/Kuala_Lumpur"));

    @Test
    void credentialLinesAreSeparatedWithBreaks() {
        var mail = emails.credentials(user("Tan <b>Ah</b> Kow", "zh-CN"), "acme", "Abc23456789x");

        assertThat(mail.html()).contains("用户名：tak@acme<br>临时密码：Abc23456789x<br>登录地址：https://chat.example.test/login<br>");
        assertThat(mail.html()).doesNotContain("pre-line");
        // 真名里的尖括号照样转义，不会变成 HTML
        assertThat(mail.html()).contains("Tan &lt;b&gt;Ah&lt;/b&gt; Kow").doesNotContain("<b>Ah</b>");
        // 纯文本版本还是一行一项
        assertThat(mail.text()).contains("用户名：tak@acme\n临时密码：Abc23456789x\n");
    }

    @Test
    void englishMailToo() {
        var mail = emails.credentials(user("Tan Ah Kow", "en"), "acme", "Abc23456789x");

        assertThat(mail.html()).contains("Username: tak@acme<br>Temporary password: Abc23456789x<br>");
    }

    @Test
    void breaksEscapeEachLine() {
        assertThat(AuthEmails.lines("a < b\n\nc & d")).isEqualTo("a &lt; b<br><br>c &amp; d");
    }

    private static UserRow user(String name, String locale) {
        var now = Instant.parse("2026-12-05T02:00:00Z");
        return new UserRow(UUID.randomUUID(), UUID.randomUUID(), "tak@example.test", now, "hash", name, locale, "system",
            "tak", AccountStatus.active, "superadmin", false, true, now.plusSeconds(72 * 3600), null, now, null);
    }
}
