package app.chat.activity.internal;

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

/** 更新内容：超级管理员写草稿、发布（版本号自动加）、改字；每个人的「动态」里多一条。 */
class ReleaseNotesTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    ActivityRecorder recorder;

    private final List<UUID> bosses = new ArrayList<>();

    @BeforeEach
    @AfterEach
    void empty() {
        recorder.settle();
        jdbc.sql("DELETE FROM release_notes").update();
        // 共用的库：不留下多出来的超级管理员
        bosses.forEach(id -> jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", id).update());
        bosses.clear();
    }

    @Test
    void onlySuperAdminsCanWrite() {
        var plain = employee("Plain");
        assertThat(plain.get("/api/platform/releases").status()).isEqualTo(404);
        assertThat(plain.post("/api/platform/releases", Map.of()).code()).isEqualTo("not_found");
        assertThat(plain.get("/api/releases").json()).isEmpty();
        assertThat(client().get("/api/releases").status()).isEqualTo(401);
    }

    @Test
    void versionGoesUpByWhatIsInTheRelease() {
        var boss = boss();
        assertThat(publish(boss, "1.0.0", false, item("fixed", "第一版")).status()).isEqualTo(201);
        assertThat(publish(boss, "1.0.1", false, item("fixed", "小修"), item("better", "更快")).status()).isEqualTo(201);
        assertThat(publish(boss, "1.1.0", false, item("fixed", "小修"), item("new", "新功能")).status()).isEqualTo(201);
        assertThat(publish(boss, "2.0.0", true, item("better", "大改版")).status()).isEqualTo(201);

        // 点了两下、别人刚发过：页面上的号已经不对，不会多发一版
        var again = publish(boss, "2.0.0", true, item("better", "大改版"));
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.code()).isEqualTo("release_version_changed");

        var list = employee("Reader").get("/api/releases").json();
        assertThat(list.valueStream().map(r -> r.path("version").asString()))
            .containsExactly("2.0.0", "1.1.0", "1.0.1", "1.0.0");
    }

    @Test
    void draftIsOnlyForSuperAdminsAndGoesAwayWhenPublished() {
        var boss = boss();
        var draft = Map.of("big", false, "items", List.of(item("new", "写到一半"), Map.of("tag", "fixed", "title", " ")));
        var saved = boss.put("/api/platform/releases/draft", draft);
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        assertThat(saved.json().path("draft").path("items")).hasSize(1);
        assertThat(boss.put("/api/platform/releases/draft", draft).status()).isEqualTo(200);
        assertThat(boss.get("/api/releases").json()).isEmpty();

        assertThat(publish(boss, "1.0.0", false, item("new", "写完了")).status()).isEqualTo(201);
        assertThat(boss.get("/api/platform/releases").json().path("draft").isNull()).isTrue();

        // 全清空就是不要草稿了
        boss.put("/api/platform/releases/draft", draft);
        var cleared = boss.put("/api/platform/releases/draft", Map.of("big", false, "items", List.of()));
        assertThat(cleared.json().path("draft").isNull()).isTrue();
    }

    @Test
    void publishingNeedsTitles() {
        var boss = boss();
        assertThat(publish(boss, "1.0.0", false).status()).isEqualTo(400);
        assertThat(publish(boss, "1.0.0", false, Map.of("tag", "new", "detail", "没有标题")).status()).isEqualTo(400);
        assertThat(publish(boss, "1.0.0", false, item("other", "标签不对")).status()).isEqualTo(400);
        assertThat(publish(boss, "1.0.0", false, item("new", "长".repeat(81))).status()).isEqualTo(400);
    }

    @Test
    void everyoneGetsOneActivityAndEditingKeepsTheVersion() {
        var reader = employee("Reader");
        var boss = boss();
        var id = publish(boss, "1.0.0", false, item("new", "能快进了"), item("fixed", "小修")).json().path("id").asString();
        recorder.settle();

        var row = reader.get("/api/activity?filter=updates").json().path("items").get(0);
        assertThat(row.path("kind").asString()).isEqualTo("release");
        assertThat(row.path("read").asBoolean()).isFalse();
        assertThat(row.path("actor").isNull()).isTrue();
        assertThat(row.path("release").path("version").asString()).isEqualTo("1.0.0");
        assertThat(row.path("release").path("title").asString()).isEqualTo("能快进了");
        assertThat(row.path("release").path("count").asInt()).isEqualTo(2);
        assertThat(reader.get("/api/activity/unread-count").json().path("count").asInt()).isEqualTo(1);
        assertThat(boss.get("/api/activity?filter=updates").json().path("items")).hasSize(1);

        var edited = boss.put("/api/platform/releases/" + id, Map.of("big", true, "items", List.of(item("new", "改了字"))));
        assertThat(edited.status()).as(edited.body()).isEqualTo(200);
        assertThat(edited.json().path("version").asString()).isEqualTo("1.0.0");
        recorder.settle();
        var after = reader.get("/api/activity?filter=updates").json().path("items");
        assertThat(after).hasSize(1);
        assertThat(after.get(0).path("release").path("title").asString()).isEqualTo("改了字");

        assertThat(boss.put("/api/platform/releases/" + UUID.randomUUID(),
            Map.of("big", false, "items", List.of(item("new", "没有这一版")))).status()).isEqualTo(404);
        assertThat(boss.put("/api/platform/releases/nope",
            Map.of("big", false, "items", List.of(item("new", "没有这一版")))).status()).isEqualTo(404);
    }

    private ApiClient boss() {
        var email = uniqueEmail("release-boss");
        var id = accounts.employee(email, "Boss");
        accounts.makePlatformAdmin(id);
        bosses.add(id);
        return signedIn(email);
    }

    private static Map<String, Object> item(String tag, String title) {
        return Map.of("tag", tag, "title", title);
    }

    @SafeVarargs
    private static ApiClient.Response publish(ApiClient boss, String version, boolean big, Map<String, Object>... items) {
        var body = new HashMap<String, Object>();
        body.put("version", version);
        body.put("big", big);
        body.put("items", List.of(items));
        return boss.post("/api/platform/releases", body);
    }
}
