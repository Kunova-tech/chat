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
    "chat.push.unseen-delay=2s",
    "chat.dev-admin.file=build/test-dev-admin.properties", "chat.calendar.reminders.enabled=false",
    // 测试里没有转换服务：Word、Excel、PPT 的预览回 503
    "chat.preview.url=",
    "chat.office.secret=" + FakeOffice.SECRET, "chat.office.callback-url=http://backend.test",
    // 部门名单从假的 AIOS 拿，测试自己决定什么时候去拿（ADR-0042）
    "chat.aios.key=" + FakeAios.KEY, "chat.aios.sync.enabled=false",
    "chat.work.key=" + FakeAios.WORK_KEY, "chat.work.sync.enabled=false",
    // 链接卡片的测试网站开在本机（正式环境不抓内网地址）
    "chat.link-previews.allow-private-addresses=true"})
@Import(IntegrationTest.Infra.class)
public abstract class IntegrationTest {

    public static final String PASSWORD = "Correct-horse-battery";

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
        org.springframework.test.context.DynamicPropertyRegistrar office() {
            return registry -> registry.add("chat.office.api-url", FakeOffice::url);
        }

        @Bean
        org.springframework.test.context.DynamicPropertyRegistrar aios() {
            return registry -> {
                registry.add("chat.aios.url", FakeAios::url);
                registry.add("chat.work.url", FakeAios::url);
            };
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

        @Bean
        @Primary
        RecordingNativePushSender recordingNativePushSender() {
            return new RecordingNativePushSender();
        }

        /** 通话模块用的时钟：测试里可以拨快 */
        @Bean
        @Primary
        MutableClock testClock() {
            return new MutableClock();
        }

        /** 通话模块问 LiveKit 房间情况：测试里用假的 */
        @Bean
        @Primary
        FakeLiveKitRooms fakeLiveKitRooms() {
            return new FakeLiveKitRooms();
        }

        @Bean
        RecordingCallEvents recordingCallEvents() {
            return new RecordingCallEvents();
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
    protected MutableClock clock;

    @Autowired
    protected RecordingCallEvents callEvents;

    @Autowired
    protected FakeLiveKitRooms liveKitRooms;

    @Autowired
    private StringRedisTemplate redis;

    /** 每个测试前时钟回到现在（上一个测试可能拨快过）。 */
    @BeforeEach
    void resetClock() {
        clock.reset();
        liveKitRooms.reset();
    }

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

    /** kunzz 里一个员工，用邮箱登录，返回已登录的客户端。 */
    protected ApiClient signedUp(String email, String displayName) {
        accounts.employee(email, displayName);
        return signedIn(email);
    }

    /** 用邮箱和 {@link #PASSWORD} 登录，返回已登录的客户端。 */
    protected ApiClient signedIn(String email) {
        var client = client();
        var response = client.post("/api/auth/login", Map.of("email", email, "password", PASSWORD));
        assertThat(response.status()).as("login %s: %s", email, response.body()).isEqualTo(200);
        return client;
    }

    /** kunzz 里一个公司管理员（随机邮箱），返回已登录的客户端。 */
    protected ApiClient companyAdmin() {
        var email = uniqueEmail("boss");
        accounts.makeSuperadmin(accounts.employee(email, "Boss"));
        return signedIn(email);
    }

    /** 这个客户端登录的账号的 id。 */
    protected static String idOf(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    /**
     * 团队只有公司管理员能建：这里临时找一个管理员，建好团队，leader 当负责人（可以为 null），其他人当成员，
     * 再由建团队的管理员（自动是负责人）把成员都拉进默认频道。
     * 返回团队 id。团队名不能重名，所有测试共用一个库，所以名字后面加一段随机的，不要在测试里断言完整的团队名。
     */
    protected String createTeam(String name, ApiClient leader, ApiClient... members) {
        var body = new java.util.HashMap<String, Object>();
        body.put("name", name + " " + java.util.UUID.randomUUID().toString().substring(0, 8));
        body.put("memberIds", java.util.Arrays.stream(members).map(IntegrationTest::idOf).toList());
        body.put("leaderIds", leader == null ? java.util.List.of() : java.util.List.of(idOf(leader)));
        var admin = companyAdmin();
        var created = admin.post("/api/teams", body);
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        var teamId = created.json().path("id").asString();
        // 默认频道只自动放负责人：像负责人那样把成员都拉进默认频道，测试里大家照旧在「综合」里聊
        var memberIds = (java.util.List<?>) body.get("memberIds");
        if (!memberIds.isEmpty()) {
            for (var c : admin.get("/api/teams/" + teamId + "/conversations").json()) {
                if (c.path("isDefault").asBoolean()) {
                    var added = admin.post("/api/conversations/" + c.path("id").asString() + "/members",
                        java.util.Map.of("userIds", memberIds));
                    assertThat(added.status()).as(added.body()).isEqualTo(200);
                }
            }
        }
        return teamId;
    }

    /** kunzz 里一个新员工（随机邮箱），返回已登录的客户端。 */
    protected ApiClient employee(String displayName) {
        var email = uniqueEmail("u");
        accounts.employee(email, displayName);
        return signedIn(email);
    }
}
