package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 更新内容：超级管理员写草稿、发布（版本号自动加）、改字、删除；每个人自己记读没读。 */
class ReleaseNotesTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    private final List<UUID> bosses = new ArrayList<>();

    @BeforeEach
    @AfterEach
    void empty() {
        jdbc.sql("DELETE FROM release_notes").update();
        // 共用的库：不留下多出来的超级管理员
        bosses.forEach(id -> jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", id).update());
        bosses.clear();
    }

    @Test
    void onlySuperAdminsCanWrite() {
        var id = publish(boss(), "1.0.0", "fix", content("第一版")).json().path("id").asString();
        var plain = employee("Plain");
        assertThat(plain.get("/api/platform/releases").status()).isEqualTo(404);
        assertThat(publish(plain, "1.1.0", "feature", content("不是超级管理员")).code()).isEqualTo("not_found");
        assertThat(plain.delete("/api/platform/releases/" + id).status()).isEqualTo(404);
        assertThat(plain.get("/api/releases").json()).hasSize(1);
        assertThat(client().get("/api/releases").status()).isEqualTo(401);
    }

    @Test
    void versionGoesUpByTheChosenLevel() {
        var boss = boss();
        // 第一版不管选什么都是 1.0.0
        assertThat(publish(boss, "1.0.0", "big", content("第一版")).status()).isEqualTo(201);
        assertThat(publish(boss, "1.0.1", "fix", content("小修")).status()).isEqualTo(201);
        assertThat(publish(boss, "1.1.0", "feature", content("新功能")).status()).isEqualTo(201);
        assertThat(publish(boss, "2.0.0", "big", content("大改版")).status()).isEqualTo(201);

        // 点了两下、别人刚发过：页面上的号已经不对，不会多发一版
        var again = publish(boss, "2.0.0", "big", content("大改版"));
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.code()).isEqualTo("release_version_changed");

        var list = employee("Reader").get("/api/releases").json();
        assertThat(list.valueStream().map(r -> r.path("version").asString()))
            .containsExactly("2.0.0", "1.1.0", "1.0.1", "1.0.0");
    }

    @Test
    void draftIsOnlyForSuperAdminsAndGoesAwayWhenPublished() {
        var boss = boss();
        var draft = Map.of("level", "fix", "content", Map.of("title", "写到一半", "body", "<p>&nbsp;<br></p>"));
        var saved = boss.put("/api/platform/releases/draft", draft);
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        assertThat(saved.json().path("draft").path("content").path("title").asString()).isEqualTo("写到一半");
        assertThat(saved.json().path("draft").path("content").path("body").isNull()).isTrue();
        assertThat(saved.json().path("draft").path("level").asString()).isEqualTo("fix");
        assertThat(boss.put("/api/platform/releases/draft", draft).status()).isEqualTo(200);
        assertThat(boss.get("/api/releases").json()).isEmpty();

        assertThat(publish(boss, "1.0.0", "feature", content("写完了")).status()).isEqualTo(201);
        assertThat(boss.get("/api/platform/releases").json().path("draft").isNull()).isTrue();

        // 全清空就是不要草稿了
        boss.put("/api/platform/releases/draft", draft);
        var cleared = boss.put("/api/platform/releases/draft", Map.of("level", "fix", "content", Map.of("title", " ")));
        assertThat(cleared.json().path("draft").isNull()).isTrue();
    }

    @Test
    void publishingNeedsATitleAndABody() {
        var boss = boss();
        assertThat(publish(boss, "1.0.0", "fix", Map.of("title", "没有正文", "body", "<ul><li><br></li></ul>")).status()).isEqualTo(400);
        assertThat(publish(boss, "1.0.0", "fix", Map.of("body", "<p>没有标题</p>")).status()).isEqualTo(400);
        assertThat(publish(boss, "1.0.0", "other", content("级别不对")).status()).isEqualTo(400);
        assertThat(publish(boss, "1.0.0", "fix", content("长".repeat(81))).status()).isEqualTo(400);
        // 英文只写了一半
        assertThat(publish(boss, "1.0.0", "fix", Map.of("title", "标题", "body", "<p>正文</p>", "titleEn", "Title")).status())
            .isEqualTo(400);
    }

    @Test
    void everyoneReadsForThemselves() {
        var reader = employee("Reader");
        var other = employee("Other");
        var boss = boss();
        var first = publish(boss, "1.0.0", "fix", content("第一版")).json().path("id").asString();
        publish(boss, "1.1.0", "feature", content("第二版"));
        assertThat(unread(reader)).containsExactly("1.1.0", "1.0.0");
        // 大家看的列表里没有是谁发布的，写更新的页面有
        assertThat(reader.get("/api/releases").json().get(0).path("publisher").isNull()).isTrue();
        assertThat(boss.get("/api/platform/releases").json().path("published").get(0).path("publisher").asString())
            .isEqualTo("Boss");

        assertThat(reader.post("/api/releases/" + first + "/read", null).status()).isEqualTo(204);
        assertThat(reader.post("/api/releases/" + first + "/read", null).status()).isEqualTo(204);
        assertThat(unread(reader)).containsExactly("1.1.0");
        assertThat(unread(other)).hasSize(2);
        assertThat(reader.post("/api/releases/read-all", null).status()).isEqualTo(204);
        assertThat(unread(reader)).isEmpty();
        assertThat(reader.post("/api/releases/" + UUID.randomUUID() + "/read", null).status()).isEqualTo(404);
        assertThat(reader.post("/api/releases/nope/read", null).status()).isEqualTo(404);

        // 后来才来的人：以前发的不算没读
        assertThat(unread(employee("Newcomer"))).isEmpty();
    }

    @Test
    void editingKeepsTheVersionAndWhoHasReadIt() {
        var reader = employee("Reader");
        var boss = boss();
        var id = publish(boss, "1.0.0", "feature", content("能快进了")).json().path("id").asString();
        reader.post("/api/releases/" + id + "/read", null);

        var edited = boss.put("/api/platform/releases/" + id, Map.of("level", "big", "content", content("改了字")));
        assertThat(edited.status()).as(edited.body()).isEqualTo(200);
        assertThat(edited.json().path("version").asString()).isEqualTo("1.0.0");
        var after = reader.get("/api/releases").json().get(0);
        assertThat(after.path("content").path("title").asString()).isEqualTo("改了字");
        assertThat(after.path("read").asBoolean()).isTrue();

        assertThat(boss.put("/api/platform/releases/" + UUID.randomUUID(),
            Map.of("level", "fix", "content", content("没有这一版"))).status()).isEqualTo(404);
        assertThat(boss.put("/api/platform/releases/nope",
            Map.of("level", "fix", "content", content("没有这一版"))).status()).isEqualTo(404);
    }

    @Test
    void deletingTakesItAwayFromEveryone() {
        var reader = employee("Reader");
        var boss = boss();
        publish(boss, "1.0.0", "fix", content("第一版"));
        var id = publish(boss, "1.1.0", "feature", content("发错了")).json().path("id").asString();
        reader.post("/api/releases/" + id + "/read", null);
        boss.put("/api/platform/releases/draft", Map.of("level", "fix", "content", content("草稿")));

        assertThat(boss.delete("/api/platform/releases/" + id).status()).isEqualTo(204);
        assertThat(boss.delete("/api/platform/releases/" + id).status()).isEqualTo(404);
        assertThat(reader.get("/api/releases").json()).hasSize(1);
        assertThat(boss.get("/api/platform/releases").json().path("draft").isNull()).isFalse();
        // 空出来的号下一版接着用
        assertThat(publish(boss, "1.1.0", "feature", content("重新发")).status()).isEqualTo(201);
    }

    private static List<String> unread(ApiClient client) {
        return client.get("/api/releases").json().valueStream().filter(r -> !r.path("read").asBoolean())
            .map(r -> r.path("version").asString()).toList();
    }

    private ApiClient boss() {
        var email = uniqueEmail("release-boss");
        var id = accounts.employee(email, "Boss");
        accounts.makePlatformAdmin(id);
        bosses.add(id);
        return signedIn(email);
    }

    private static Map<String, Object> content(String title) {
        return Map.of("title", title, "body", "<p>正文</p>");
    }

    private static ApiClient.Response publish(ApiClient boss, String version, String level, Map<String, Object> content) {
        var body = new HashMap<String, Object>();
        body.put("version", version);
        body.put("level", level);
        body.put("content", content);
        return boss.post("/api/platform/releases", body);
    }
}
