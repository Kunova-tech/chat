package app.chat.support;

import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 用真实的 PostgreSQL 和 Redis 启动整个应用，通过 HTTP 测接口。
 * 所有继承它的测试共用同一个 Spring 上下文和容器。本机没开 Docker 时跳过；CI 上一定会跑。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "chat.files.root=build/test-files", "chat.push.key-file=build/test-vapid.properties"})
@Import(IntegrationTest.Infra.class)
public abstract class IntegrationTest {

    public static final String PASSWORD = "correct-horse-battery";

    @TestConfiguration(proxyBeanMethods = false)
    static class Infra {

        @Bean
        @ServiceConnection
        PostgreSQLContainer postgres() {
            return new PostgreSQLContainer("postgres:18-alpine");
        }

        @Bean
        @ServiceConnection(name = "redis")
        GenericContainer<?> redis() {
            return new GenericContainer<>("redis:8-alpine").withExposedPorts(6379);
        }

        @Bean
        @Primary
        RecordingMailer recordingMailer() {
            return new RecordingMailer();
        }

        @Bean
        @Primary
        RecordingPushGateway recordingPushGateway() {
            return new RecordingPushGateway();
        }
    }

    @Value("${local.server.port}")
    protected int port;

    @Value("${chat.privacy.policy-version}")
    protected String policyVersion;

    @Autowired
    protected RecordingMailer mail;

    @Autowired
    protected RecordingPushGateway pushes;

    @Autowired
    private StringRedisTemplate redis;

    /** 每个测试前清空 Redis：限速计数和会话不会互相影响。 */
    @BeforeEach
    void resetRedis() {
        redis.execute((org.springframework.data.redis.core.RedisCallback<Void>) connection -> {
            connection.serverCommands().flushAll();
            return null;
        });
    }

    protected ApiClient client() {
        return new ApiClient(port);
    }

    protected static String uniqueEmail(String name) {
        return name + "-" + UUID.randomUUID().toString().substring(0, 8) + "@example.test";
    }

    /** 注册、点验证链接，返回已登录的客户端。 */
    protected ApiClient signedUp(String email, String displayName) {
        var client = client();
        var registered = client.post("/api/auth/register", Map.of(
            "email", email, "password", PASSWORD, "displayName", displayName,
            "policyVersion", policyVersion, "locale", "zh-CN"));
        assertThat(registered.status()).isEqualTo(202);
        var verified = client.post("/api/auth/verify-email", Map.of("token", mail.lastToken(email)));
        assertThat(verified.status()).isEqualTo(200);
        return client;
    }
}
