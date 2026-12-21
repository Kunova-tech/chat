package app.chat;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 应用连数据库时的设置（application.yml 的 hikari.connection-init-sql）。 */
class DatabaseSettingsTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    /** JIT 关掉：会话列表那条查询编译要 0.4 秒，本身只要几毫秒（docs/perf「第三步：冷启动」） */
    @Test
    void jitIsOffOnAppConnections() {
        assertThat(jdbc.sql("SHOW jit").query(String.class).single()).isEqualTo("off");
    }
}
