package app.chat;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import org.junit.jupiter.api.Test;

/** 整个应用能起来，健康检查是 UP。 */
class ApplicationSmokeTests extends IntegrationTest {

    @Test
    void healthEndpointIsUp() {
        var response = client().get("/actuator/health");

        assertThat(response.status()).isEqualTo(200);
        assertThat(response.body()).contains("\"status\":\"UP\"");
    }
}
