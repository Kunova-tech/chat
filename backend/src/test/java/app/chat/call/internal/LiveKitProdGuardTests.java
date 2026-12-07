package app.chat.call.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

/** prod 里不许用开发用的 LiveKit 密钥；没配（留空）是允许的，只是通话用不了 */
class LiveKitProdGuardTests {

    @Test
    void devKeyIsRefusedAndMessageNamesTheSettingWithoutValue() {
        var props = new LiveKitProperties("wss://rtc.example.com", "devkey", "a-real-secret-value");
        assertThatThrownBy(() -> LiveKitProdGuard.check(props)).isInstanceOf(IllegalStateException.class)
            .hasMessageContaining("LIVEKIT_API_KEY").hasMessageNotContaining("devkey")
            .hasMessageNotContaining("a-real-secret-value");
    }

    @Test
    void devSecretIsRefusedAndMessageNeverPrintsIt() {
        var props = new LiveKitProperties("wss://rtc.example.com", "a-real-key", "secret");
        assertThatThrownBy(() -> LiveKitProdGuard.check(props)).isInstanceOf(IllegalStateException.class)
            .hasMessageContaining("LIVEKIT_API_SECRET").hasMessageNotContaining("secret'")
            .hasMessageNotContaining("a-real-key");
    }

    @Test
    void blankIsAllowedAndRealValuesAreAllowed() {
        assertThatCode(() -> LiveKitProdGuard.check(new LiveKitProperties("", "", ""))).doesNotThrowAnyException();
        assertThatCode(() -> LiveKitProdGuard.check(new LiveKitProperties(null, null, null))).doesNotThrowAnyException();
        assertThatCode(() -> LiveKitProdGuard.check(new LiveKitProperties("wss://rtc.example.com", "k1", "s1")))
            .doesNotThrowAnyException();
    }

    @Test
    void configuredNeedsAllThree() {
        assertThat(new LiveKitProperties("wss://x", "k", "s").configured()).isTrue();
        assertThat(new LiveKitProperties("", "k", "s").configured()).isFalse();
        assertThat(new LiveKitProperties("wss://x", " ", "s").configured()).isFalse();
        assertThat(new LiveKitProperties("wss://x", "k", null).configured()).isFalse();
    }
}
