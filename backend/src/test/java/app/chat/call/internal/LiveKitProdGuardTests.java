package app.chat.call.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;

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

    /** compose 把没设的 LIVEKIT_* 传成空字符串：application.yml 的默认值（devkey 等）不能顶上来，否则 prod 起不来 */
    @Test
    void emptyEnvVarsOverrideTheDevDefaultsInApplicationYml() {
        var env = new StandardEnvironment();
        env.getPropertySources().addFirst(new MapPropertySource("env",
            Map.of("LIVEKIT_URL", "", "LIVEKIT_API_KEY", "", "LIVEKIT_API_SECRET", "")));
        var props = new LiveKitProperties(env.resolvePlaceholders("${LIVEKIT_URL:ws://localhost:7880}"),
            env.resolvePlaceholders("${LIVEKIT_API_KEY:devkey}"), env.resolvePlaceholders("${LIVEKIT_API_SECRET:secret}"));
        assertThat(props.configured()).isFalse();
        assertThatCode(() -> LiveKitProdGuard.check(props)).doesNotThrowAnyException();
    }
}
