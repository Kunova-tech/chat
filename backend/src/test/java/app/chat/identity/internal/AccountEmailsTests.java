package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/**
 * 邮件的 HTML 版本：每行用 &lt;br&gt; 分开（Outlook 不认 white-space: pre-line，不然几行字挤成一行），
 * 每行里的内容照样转义。
 */
class AccountEmailsTests {

    private final AuthEmails authEmails = new AuthEmails("https://chat.example.test/");

    @Test
    void setPasswordMailHasTheLinkAndNoPassword() {
        var zh = authEmails.setPassword("tak@example.test", "Tan Ah Kow", "zh-CN", "abc_DEF-123");
        var en = authEmails.setPassword("tak@example.test", "Tan Ah Kow", "en", "abc_DEF-123");

        assertThat(zh.subject()).isEqualTo("设置密码，开始用 Chat");
        assertThat(zh.text()).startsWith("Tan Ah Kow，你好：")
            .contains("https://chat.example.test/set-password?token=abc_DEF-123")
            .contains("链接 72 小时内有效，只能用一次。")
            .contains("以后登录填这个邮箱：tak@example.test")
            .doesNotContain("临时密码");
        assertThat(zh.html()).contains("设好就直接登录。<br>链接 72 小时内有效，只能用一次。<br>").contains(">设置密码</a>");
        assertThat(zh.html()).doesNotContain("pre-line");
        assertThat(en.subject()).isEqualTo("Set your password to start using Chat");
        assertThat(en.text()).startsWith("Hi Tan Ah Kow,").contains("set-password?token=abc_DEF-123")
            .contains("sign in with this email: tak@example.test");
    }

    @Test
    void breaksEscapeEachLine() {
        assertThat(AuthEmails.lines("a < b\n\nc & d")).isEqualTo("a &lt; b<br><br>c &amp; d");
    }
}
