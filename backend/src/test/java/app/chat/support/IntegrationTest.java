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
    "chat.files.root=build/test-files", "chat.avatars.root=build/test-avatars",
    "chat.push.key-file=build/test-vapid.properties",
    "chat.dev-admin.file=build/test-dev-admin.properties"})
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
    protected TestAccounts accounts;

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

    /** kunzz 里一个还没有用户名的老账号（用邮箱登录），返回已登录的客户端。 */
    protected ApiClient signedUp(String email, String displayName) {
        accounts.legacy(email, displayName);
        return signedIn(email);
    }

    /** 用 {@link #PASSWORD} 登录，返回已登录的客户端。 */
    protected ApiClient signedIn(String login) {
        var client = client();
        var response = client.post("/api/auth/login", Map.of("username", login, "password", PASSWORD));
        assertThat(response.status()).as("login %s: %s", login, response.body()).isEqualTo(200);
        return client;
    }

    /** 公司里一个新员工（随机用户名 u + 8 位十六进制），用「用户名@公司ID」登录，返回已登录的客户端。 */
    protected ApiClient employee(String companyCode, String displayName) {
        var username = "u" + UUID.randomUUID().toString().substring(0, 8);
        accounts.employee(companyCode, username, uniqueEmail(username), displayName);
        return signedIn(username + "@" + companyCode);
    }
}
