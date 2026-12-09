package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** 带着链接令牌或密码的请求对象被打进日志时不能带出它们（ADR-0011）。 */
class DtosTests {

    private static final String TOKEN = "secret-token-abc123";
    private static final String PASSWORD = "secret-password-456";

    @Test
    void adminRequestsKeepEmailsOutOfToString() {
        var add = new AdminDtos.AddEmployeeRequest("Bob Tan", "bob@example.test", "en", "012-345 6789", "Finance").toString();
        var change = new AdminDtos.ChangeEmailRequest("bob@example.test").toString();

        assertThat(add + change).doesNotContain("bob@example.test").doesNotContain("Bob Tan").doesNotContain("6789");
        assertThat(add).contains("AddEmployeeRequest");
        assertThat(change).contains("ChangeEmailRequest");
    }

    @Test
    void tokenAndPasswordStayOutOfToString() {
        var printed = String.join("\n",
            new Dtos.SetPasswordCheckRequest(TOKEN).toString(),
            new Dtos.SetPasswordRequest(TOKEN, PASSWORD).toString(),
            new Dtos.ResetPasswordRequest(TOKEN, PASSWORD).toString(),
            new Dtos.InitialPasswordRequest(PASSWORD).toString(),
            new Dtos.LoginRequest("ann@example.test", PASSWORD).toString());

        assertThat(printed).doesNotContain(TOKEN).doesNotContain(PASSWORD).doesNotContain("ann@example.test");
        assertThat(printed).contains("SetPasswordCheckRequest", "SetPasswordRequest", "ResetPasswordRequest",
            "InitialPasswordRequest", "LoginRequest");
    }
}
