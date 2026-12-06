package app.chat.identity;

import java.time.OffsetDateTime;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V10：私聊和小群不再属于团队。每个用例自己建一个空库，Flyway 先跑到 V9、造数据，再跑 V10。
 * 不起 Spring，也不碰其他测试共用的库。
 */
@Testcontainers(disabledWithoutDocker = true)
class CompanyChatsMigrationTests {

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18-alpine");

    private static JdbcClient admin;

    @BeforeAll
    static void connectAdmin() {
        admin = JdbcClient.create(dataSource(POSTGRES.getDatabaseName()));
    }

    @Test
    void chatsLeaveTheirTeams() {
        var jdbc = databaseAt("9");
        var a = user(jdbc);
        var b = user(jdbc);
        var team = team(jdbc, a);
        var channel = channel(jdbc, team, "general");
        var dm = chat(jdbc, team, "dm", key(a, b), now(-1));
        for (var user : new UUID[] {a, b}) {
            jdbc.sql("INSERT INTO conversation_members (conversation_id, user_id, team_id) VALUES (:c, :u, :t)")
                .param("c", dm).param("u", user).param("t", team).update();
        }
        jdbc.sql("INSERT INTO conversation_members (conversation_id, user_id, team_id) VALUES (:c, :u, :t)")
            .param("c", channel).param("u", a).param("t", team).update();
        var message = message(jdbc, team, dm, a);
        var channelMessage = message(jdbc, team, channel, a);
        jdbc.sql("INSERT INTO message_reactions (message_id, user_id, team_id, emoji) VALUES (:m, :u, :t, 'x')")
            .param("m", message).param("u", b).param("t", team).update();
        jdbc.sql("INSERT INTO message_reactions (message_id, user_id, team_id, emoji) VALUES (:m, :u, :t, 'x')")
            .param("m", channelMessage).param("u", b).param("t", team).update();
        jdbc.sql("INSERT INTO mentions (message_id, user_id, team_id, conversation_id) VALUES (:m, :u, :t, :c)")
            .param("m", message).param("u", b).param("t", team).param("c", dm).update();
        jdbc.sql("INSERT INTO mentions (message_id, user_id, team_id, conversation_id) VALUES (:m, :u, :t, :c)")
            .param("m", channelMessage).param("u", b).param("t", team).param("c", channel).update();
        attachment(jdbc, team, dm, message, a);
        attachment(jdbc, team, channel, channelMessage, a);

        migrateTo10();

        assertThat(count(jdbc, "conversations", "id = :c AND team_id IS NULL", dm)).isEqualTo(1);
        assertThat(count(jdbc, "conversation_members", "conversation_id = :c AND team_id IS NULL", dm)).isEqualTo(2);
        assertThat(count(jdbc, "messages", "conversation_id = :c AND team_id IS NULL", dm)).isEqualTo(1);
        assertThat(count(jdbc, "message_reactions", "message_id = :c AND team_id IS NULL", message)).isEqualTo(1);
        assertThat(count(jdbc, "mentions", "conversation_id = :c AND team_id IS NULL", dm)).isEqualTo(1);
        assertThat(count(jdbc, "attachments", "conversation_id = :c AND team_id IS NULL", dm)).isEqualTo(1);

        assertThat(count(jdbc, "conversations", "id = :c AND team_id IS NOT NULL", channel)).isEqualTo(1);
        assertThat(count(jdbc, "conversation_members", "conversation_id = :c AND team_id IS NOT NULL", channel))
            .isEqualTo(1);
        assertThat(count(jdbc, "messages", "conversation_id = :c AND team_id IS NOT NULL", channel)).isEqualTo(1);
        assertThat(count(jdbc, "message_reactions", "message_id = :c AND team_id IS NOT NULL", channelMessage))
            .isEqualTo(1);
        assertThat(count(jdbc, "mentions", "conversation_id = :c AND team_id IS NOT NULL", channel)).isEqualTo(1);
        assertThat(count(jdbc, "attachments", "conversation_id = :c AND team_id IS NOT NULL", channel)).isEqualTo(1);
    }

    @Test
    void duplicateChatsKeepNewestKey() {
        var jdbc = databaseAt("9");
        var a = user(jdbc);
        var b = user(jdbc);
        var c = user(jdbc);
        var team1 = team(jdbc, a);
        var team2 = team(jdbc, a);
        var pairKey = key(a, b);
        var groupKey = key(a, b, c);
        var oldDm = chat(jdbc, team1, "dm", pairKey, now(-10));
        var newDm = chat(jdbc, team2, "dm", pairKey, now(-1));
        var oldGroup = chat(jdbc, team1, "group", groupKey, now(-5));
        var newGroup = chat(jdbc, team2, "group", groupKey, now(-2));
        // 没发过消息的排最后：另一个有消息的保留
        var emptyDm = chat(jdbc, team1, "dm", key(a, c), null);
        var usedDm = chat(jdbc, team2, "dm", key(a, c), now(-3));
        message(jdbc, team1, oldDm, a);
        message(jdbc, team2, newDm, a);
        message(jdbc, team1, oldGroup, a);
        message(jdbc, team2, newGroup, a);
        message(jdbc, team1, oldGroup, b);

        migrateTo10();

        assertThat(memberKey(jdbc, newDm)).isEqualTo(pairKey);
        assertThat(memberKey(jdbc, oldDm)).isNull();
        assertThat(memberKey(jdbc, newGroup)).isEqualTo(groupKey);
        assertThat(memberKey(jdbc, oldGroup)).isNull();
        assertThat(memberKey(jdbc, usedDm)).isEqualTo(key(a, c));
        assertThat(memberKey(jdbc, emptyDm)).isNull();
        assertThat(count(jdbc, "messages", "conversation_id = :c", oldDm)).isEqualTo(1);
        assertThat(count(jdbc, "messages", "conversation_id = :c", newDm)).isEqualTo(1);
        assertThat(count(jdbc, "messages", "conversation_id = :c", oldGroup)).isEqualTo(2);
        assertThat(count(jdbc, "messages", "conversation_id = :c", newGroup)).isEqualTo(1);
        // 全员范围内同一组人只剩一个带 key 的会话
        assertThat(jdbc.sql("SELECT count(*) FROM conversations WHERE member_key = :k").param("k", pairKey)
            .query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    void guestsBecomeMembers() {
        var jdbc = databaseAt("9");
        var owner = user(jdbc);
        var guest = user(jdbc);
        var team = team(jdbc, owner);
        jdbc.sql("INSERT INTO team_members (team_id, user_id, role) VALUES (:t, :u, 'guest')")
            .param("t", team).param("u", guest).update();
        jdbc.sql("""
                INSERT INTO invites (id, team_id, token_hash, role, created_by, expires_at)
                VALUES (:id, :t, :h, 'guest', :u, now() + interval '1 day')
                """)
            .param("id", UUID.randomUUID()).param("t", team).param("h", UUID.randomUUID().toString())
            .param("u", owner).update();

        migrateTo10();

        assertThat(jdbc.sql("SELECT role FROM team_members WHERE team_id = :t AND user_id = :u")
            .param("t", team).param("u", guest).query(String.class).single()).isEqualTo("member");
        assertThat(jdbc.sql("SELECT role FROM invites WHERE team_id = :t").param("t", team)
            .query(String.class).single()).isEqualTo("member");
        var other = user(jdbc);
        assertThatThrownBy(() -> jdbc.sql("INSERT INTO team_members (team_id, user_id, role) VALUES (:t, :u, 'guest')")
            .param("t", team).param("u", other).update()).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.sql("""
                INSERT INTO invites (id, team_id, token_hash, role, created_by, expires_at)
                VALUES (:id, :t, :h, 'guest', :u, now() + interval '1 day')
                """)
            .param("id", UUID.randomUUID()).param("t", team).param("h", UUID.randomUUID().toString())
            .param("u", owner).update()).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void channelNeedsTeam() {
        var jdbc = databaseAt("9");
        var owner = user(jdbc);
        var team = team(jdbc, owner);

        migrateTo10();

        // 频道没有团队
        assertThatThrownBy(() -> jdbc.sql("INSERT INTO conversations (id, type, name) VALUES (:id, 'channel', 'x')")
            .param("id", UUID.randomUUID()).update()).isInstanceOf(DataIntegrityViolationException.class);
        // 私聊带团队
        assertThatThrownBy(() -> jdbc.sql("INSERT INTO conversations (id, team_id, type) VALUES (:id, :t, 'dm')")
            .param("id", UUID.randomUUID()).param("t", team).update())
            .isInstanceOf(DataIntegrityViolationException.class);
        // 小群带团队
        assertThatThrownBy(() -> jdbc.sql("INSERT INTO conversations (id, team_id, type) VALUES (:id, :t, 'group')")
            .param("id", UUID.randomUUID()).param("t", team).update())
            .isInstanceOf(DataIntegrityViolationException.class);
        // 正常的两种
        jdbc.sql("INSERT INTO conversations (id, type) VALUES (:id, 'dm')").param("id", UUID.randomUUID()).update();
        jdbc.sql("INSERT INTO conversations (id, team_id, type, name) VALUES (:id, :t, 'channel', 'x')")
            .param("id", UUID.randomUUID()).param("t", team).update();
    }

    @Test
    void chatMemberKeyIsUniqueCompanyWide() {
        var jdbc = databaseAt("9");

        migrateTo10();

        jdbc.sql("INSERT INTO conversations (id, type, member_key) VALUES (:id, 'dm', 'k1')")
            .param("id", UUID.randomUUID()).update();
        assertThatThrownBy(() -> jdbc.sql("INSERT INTO conversations (id, type, member_key) VALUES (:id, 'dm', 'k1')")
            .param("id", UUID.randomUUID()).update()).isInstanceOf(DataIntegrityViolationException.class);
    }

    // ---- 工具 ----

    private static String currentDatabase;

    /** 建一个空库，Flyway 跑到指定版本，返回连这个库的客户端。 */
    private static JdbcClient databaseAt(String version) {
        currentDatabase = "m" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        admin.sql("CREATE DATABASE " + currentDatabase).update();
        flyway(version).migrate();
        return JdbcClient.create(dataSource(currentDatabase));
    }

    private static void migrateTo10() {
        flyway("10").migrate();
    }

    private static Flyway flyway(String target) {
        return Flyway.configure().dataSource(dataSource(currentDatabase)).locations("classpath:db/migration")
            .target(target).load();
    }

    private static DataSource dataSource(String database) {
        return new DriverManagerDataSource(POSTGRES.getJdbcUrl().replace("/" + POSTGRES.getDatabaseName(), "/" + database),
            POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private static UUID user(JdbcClient jdbc) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, email, display_name, company_id)
                VALUES (:id, :email, 'U', (SELECT id FROM companies WHERE code = 'kunzz'))
                """)
            .param("id", id).param("email", id + "@example.test").update();
        return id;
    }

    private static UUID team(JdbcClient jdbc, UUID owner) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO teams (id, name, created_by, company_id)
                VALUES (:id, 'T', :u, (SELECT id FROM companies WHERE code = 'kunzz'))
                """)
            .param("id", id).param("u", owner).update();
        return id;
    }

    private static UUID channel(JdbcClient jdbc, UUID team, String name) {
        var id = UUID.randomUUID();
        jdbc.sql("INSERT INTO conversations (id, team_id, type, name) VALUES (:id, :t, 'channel', :n)")
            .param("id", id).param("t", team).param("n", name).update();
        return id;
    }

    private static UUID chat(JdbcClient jdbc, UUID team, String type, String memberKey, OffsetDateTime lastMessageAt) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO conversations (id, team_id, type, member_key, last_message_at)
                VALUES (:id, :t, :type, :k, :at)
                """)
            .param("id", id).param("t", team).param("type", type).param("k", memberKey).param("at", lastMessageAt)
            .update();
        return id;
    }

    private static UUID message(JdbcClient jdbc, UUID team, UUID conversation, UUID sender) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO messages (id, team_id, conversation_id, seq, updated_seq, sender_id, client_msg_id, body)
                VALUES (:id, :t, :c, (SELECT coalesce(max(seq), 0) + 1 FROM messages WHERE conversation_id = :c),
                        (SELECT coalesce(max(seq), 0) + 1 FROM messages WHERE conversation_id = :c),
                        :s, :cm, 'hi')
                """)
            .param("id", id).param("t", team).param("c", conversation).param("s", sender)
            .param("cm", UUID.randomUUID()).update();
        return id;
    }

    private static void attachment(JdbcClient jdbc, UUID team, UUID conversation, UUID message, UUID uploader) {
        jdbc.sql("""
                INSERT INTO attachments (id, team_id, conversation_id, message_id, uploader_id, object_key, file_name,
                                         mime_type, size_bytes)
                VALUES (:id, :t, :c, :m, :u, 'k', 'f.txt', 'text/plain', 1)
                """)
            .param("id", UUID.randomUUID()).param("t", team).param("c", conversation).param("m", message)
            .param("u", uploader).update();
    }

    private static String key(UUID... users) {
        return java.util.Arrays.stream(users).map(UUID::toString).sorted()
            .collect(java.util.stream.Collectors.joining(","));
    }

    private static OffsetDateTime now(int daysAgo) {
        return OffsetDateTime.now().plusDays(daysAgo);
    }

    private static String memberKey(JdbcClient jdbc, UUID conversation) {
        return jdbc.sql("SELECT member_key FROM conversations WHERE id = :c").param("c", conversation)
            .query(String.class).list().getFirst();
    }

    private static int count(JdbcClient jdbc, String table, String where, UUID id) {
        return jdbc.sql("SELECT count(*) FROM " + table + " WHERE " + where).param("c", id)
            .query(Integer.class).single();
    }
}
