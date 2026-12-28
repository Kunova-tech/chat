package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

/** 正式环境的在线编辑密钥（ADR-0039）：没开可以空着，开了就不许是开发用的、太短的 */
class OfficeProdGuardTests {

    private static OfficeProperties props(String url, String secret) {
        return new OfficeProperties(url, "", "http://app:8080", secret);
    }

    @Test
    void refusesDevAndShortSecretsOnlyWhenEditingIsOn() {
        assertThatCode(() -> OfficeProdGuard.check(props("", ""))).doesNotThrowAnyException();
        assertThatCode(() -> OfficeProdGuard.check(props("https://office.x", "a".repeat(64)))).doesNotThrowAnyException();
        assertThatThrownBy(() -> OfficeProdGuard.check(props("https://office.x", OfficeProdGuard.DEV_SECRET)))
            .hasMessageContaining("OFFICE_JWT_SECRET").hasMessageNotContaining(OfficeProdGuard.DEV_SECRET);
        assertThatThrownBy(() -> OfficeProdGuard.check(props("https://office.x", "short"))).isInstanceOf(IllegalStateException.class);
    }
}
