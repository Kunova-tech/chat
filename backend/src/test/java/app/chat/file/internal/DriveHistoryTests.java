package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.activity.internal.ActivitySettled;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import tools.jackson.databind.JsonNode;

/** 文件第四期（ADR-0029）：版本历史、频道里的更新提醒、评论、收藏、管理员看空间 */
class DriveHistoryTests extends IntegrationTest {

    @Autowired
    private ApplicationContext context;

    private static String defaultChannel(ApiClient client, String teamId) {
        for (var c : client.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static String upload(ApiClient client, String query, String name, byte[] content) {
        var res = client.upload("/api/drive/files?x=1" + query, name, "application/octet-stream", content);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static ApiClient.Response newVersion(ApiClient client, String id, String name, byte[] content, String note) {
        var path = "/api/drive/items/" + id + "/versions" + (note == null ? "" : "?note=" + note);
        return client.upload(path, name, "application/octet-stream", content);
    }

    private static List<JsonNode> fileNotices(ApiClient client, String channel) {
        var result = new ArrayList<JsonNode>();
        for (var m : client.get("/api/conversations/" + channel + "/messages").json().path("messages")) {
            if ("file_updated".equals(m.path("systemEvent").path("type").asString(null))) {
                result.add(m.path("systemEvent").path("file"));
            }
        }
        return result;
    }

    @Test
    void sameNameUploadsBecomeVersions() {
        var me = employee("Owner");
        var viewer = employee("Viewer");
        var doc = upload(me, "", "plan.docx", new byte[10]);

        // 不是同一种文件不行
        assertThat(newVersion(me, doc, "plan.pdf", new byte[3], null).code()).isEqualTo("drive_version_type");
        var v2 = newVersion(me, doc, "plan.docx", new byte[20], "added%20pricing");
        assertThat(v2.status()).as(v2.body()).isEqualTo(201);
        assertThat(v2.json().path("version").asInt()).isEqualTo(2);
        assertThat(v2.json().path("size").asLong()).isEqualTo(20);

        // 版本历史：新的在前，现在这一版带说明；旧版本也占空间
        var history = me.get("/api/drive/items/" + doc + "/versions").json();
        assertThat(history.path("current").asInt()).isEqualTo(2);
        var versions = history.path("versions");
        assertThat(versions.size()).isEqualTo(2);
        assertThat(versions.get(0).path("current").asBoolean()).isTrue();
        assertThat(versions.get(0).path("note").asString()).isEqualTo("added pricing");
        assertThat(versions.get(0).path("byName").asString()).isEqualTo("Owner");
        assertThat(versions.get(1).path("number").asInt()).isEqualTo(1);
        assertThat(versions.get(1).path("expiresAt").isNull()).isFalse();
        assertThat(history.path("bytes").asLong()).isEqualTo(30);
        assertThat(me.get("/api/drive/usage").json().path("used").asLong()).isEqualTo(30);

        // 旧版本能下载；恢复成第 1 版是多了第 3 版，原来的都在
        var old = versions.get(1).path("id").asString();
        var bytes = me.download("/api/drive/items/" + doc + "/versions/" + old + "/content?download=true");
        assertThat(bytes.statusCode()).isEqualTo(200);
        assertThat(bytes.body()).hasSize(10);
        var restored = me.post("/api/drive/items/" + doc + "/versions/" + old + "/restore", Map.of());
        assertThat(restored.status()).as(restored.body()).isEqualTo(200);
        assertThat(restored.json().path("version").asInt()).isEqualTo(3);
        var after = me.get("/api/drive/items/" + doc + "/versions").json();
        assertThat(after.path("versions").size()).isEqualTo(3);
        assertThat(after.path("versions").get(0).path("restoredFrom").asInt()).isEqualTo(1);
        assertThat(me.download("/api/drive/items/" + doc + "/content").body()).hasSize(10);
        assertThat(me.get("/api/drive/usage").json().path("used").asLong()).isEqualTo(40);

        // 只能看的人能看版本历史，不能传新版本、不能恢复；看不到的人 404
        me.put("/api/drive/items/" + doc + "/shares", Map.of("entries",
            List.of(Map.of("type", "user", "id", idOf(viewer), "role", "viewer"))));
        assertThat(viewer.get("/api/drive/items/" + doc + "/versions").json().path("canEdit").asBoolean()).isFalse();
        assertThat(newVersion(viewer, doc, "plan.docx", new byte[1], null).status()).isEqualTo(403);
        assertThat(viewer.post("/api/drive/items/" + doc + "/versions/" + old + "/restore", Map.of()).status())
            .isEqualTo(403);
        assertThat(employee("Stranger").get("/api/drive/items/" + doc + "/versions").status()).isEqualTo(404);

        // 最多留 20 版：再传 20 次，最早的几版没了
        for (int i = 0; i < 20; i++) {
            assertThat(newVersion(me, doc, "plan.docx", new byte[1], null).status()).isEqualTo(201);
        }
        var many = me.get("/api/drive/items/" + doc + "/versions").json();
        assertThat(many.path("current").asInt()).isEqualTo(23);
        assertThat(many.path("versions").size()).isEqualTo(DriveVersions.KEEP);
        assertThat(many.path("versions").get(DriveVersions.KEEP - 1).path("number").asInt()).isEqualTo(4);
        assertThat(me.download("/api/drive/items/" + doc + "/versions/" + old + "/content").statusCode()).isEqualTo(404);
        assertThat(me.get("/api/drive/usage").json().path("used").asLong()).isEqualTo(20);
    }

    @Test
    void channelHearsAboutNewFilesAndVersions() {
        var leader = employee("Leader");
        var amy = employee("Amy");
        var teamId = createTeam("Notices", leader, amy);
        var channel = defaultChannel(leader, teamId);

        // 接着传两个新文件：合成一条
        var spec = upload(amy, "&channelId=" + channel, "spec.docx", new byte[4]);
        upload(amy, "&channelId=" + channel, "logo.png", new byte[4]);
        var notices = fileNotices(leader, channel);
        assertThat(notices).hasSize(1);
        assertThat(notices.get(0).path("added").asBoolean()).isTrue();
        assertThat(notices.get(0).path("files").asInt()).isEqualTo(2);
        assertThat(notices.get(0).path("itemId").asString()).isEqualTo(spec);

        // 新版本另起一条；一小时内再传，改同一条
        assertThat(newVersion(amy, spec, "spec.docx", new byte[5], "pricing").status()).isEqualTo(201);
        assertThat(newVersion(amy, spec, "spec.docx", new byte[6], null).status()).isEqualTo(201);
        notices = fileNotices(leader, channel);
        assertThat(notices).hasSize(2);
        assertThat(notices.get(1).path("added").asBoolean()).isFalse();
        assertThat(notices.get(1).path("version").asInt()).isEqualTo(3);
        assertThat(notices.get(1).path("changes").asInt()).isEqualTo(2);
        var lib = amy.get("/api/drive/channels/" + channel + "/items").json();
        assertThat(lib.path("notices").asBoolean()).isTrue();

        // 只有团队负责人能关；关了就不说了
        assertThat(amy.put("/api/drive/channels/" + channel + "/notices", Map.of("notices", false)).status())
            .isEqualTo(403);
        var off = leader.put("/api/drive/channels/" + channel + "/notices", Map.of("notices", false));
        assertThat(off.status()).as(off.body()).isEqualTo(200);
        upload(amy, "&channelId=" + channel, "later.txt", new byte[1]);
        assertThat(fileNotices(leader, channel)).hasSize(2);
        assertThat(amy.get("/api/drive/channels/" + channel + "/items").json().path("notices").asBoolean()).isFalse();
    }

    @Test
    void commentsMentionPeopleWhoCanSeeTheFile() {
        var owner = employee("Writer");
        var amy = employee("Amy");
        var bob = employee("Bob");
        var stranger = employee("Stranger");
        var doc = upload(owner, "", "brief.pdf", new byte[8]);
        owner.put("/api/drive/items/" + doc + "/shares", Map.of("entries",
            List.of(Map.of("type", "user", "id", idOf(amy), "role", "viewer"))));

        // @ Amy（能看到）和 Bob（看不到，不算）
        var body = new HashMap<String, Object>();
        body.put("body", "@Amy page 2 is off");
        body.put("page", 2);
        body.put("mentionIds", List.of(idOf(amy), idOf(bob)));
        var first = owner.post("/api/drive/items/" + doc + "/comments", body);
        assertThat(first.status()).as(first.body()).isEqualTo(201);
        assertThat(first.json().path("mentions").size()).isEqualTo(1);
        assertThat(first.json().path("page").asInt()).isEqualTo(2);
        ActivitySettled.await(context);
        var activity = amy.get("/api/activity").json().path("items");
        assertThat(activity.get(0).path("kind").asString()).isEqualTo("file_comment");
        assertThat(activity.get(0).path("file").path("name").asString()).isEqualTo("brief.pdf");
        ActivitySettled.await(context);
        assertThat(bob.get("/api/activity").json().path("items").size()).isZero();

        // 能看的人也能回复；被回复的人收到
        var commentId = first.json().path("id").asString();
        var reply = amy.post("/api/drive/items/" + doc + "/comments", Map.of("body", "fixed", "parentId", commentId));
        assertThat(reply.status()).as(reply.body()).isEqualTo(201);
        ActivitySettled.await(context);
        assertThat(owner.get("/api/activity").json().path("items").get(0).path("kind").asString())
            .isEqualTo("file_comment");
        var list = owner.get("/api/drive/items/" + doc + "/comments").json();
        assertThat(list.path("open").asInt()).isEqualTo(1);
        assertThat(list.path("comments").get(0).path("replies").size()).isEqualTo(1);
        assertThat(stranger.get("/api/drive/items/" + doc + "/comments").status()).isEqualTo(404);

        // 列表里带没解决的评论数；只能看的人不能解决别人的评论，写的人能
        assertThat(owner.get("/api/drive/items").json().path("items").get(0).path("comments").asInt()).isEqualTo(1);
        assertThat(amy.put("/api/drive/items/" + doc + "/comments/" + commentId + "/resolved", Map.of("resolved", true))
            .status()).isEqualTo(403);
        assertThat(owner.put("/api/drive/items/" + doc + "/comments/" + commentId + "/resolved", Map.of("resolved", true))
            .status()).isEqualTo(204);
        assertThat(owner.get("/api/drive/items/" + doc + "/comments").json().path("open").asInt()).isZero();
        assertThat(owner.get("/api/drive/items").json().path("items").get(0).path("comments").asInt()).isZero();

        // 删：自己的能删，别人的不行（主人可以）
        var replyId = reply.json().path("id").asString();
        assertThat(amy.delete("/api/drive/items/" + doc + "/comments/" + commentId).status()).isEqualTo(403);
        assertThat(amy.delete("/api/drive/items/" + doc + "/comments/" + replyId).status()).isEqualTo(204);
        assertThat(owner.delete("/api/drive/items/" + doc + "/comments/" + commentId).status()).isEqualTo(204);
        assertThat(owner.post("/api/drive/items/" + doc + "/comments", Map.of("body", " ")).status()).isEqualTo(400);
    }

    @Test
    void starsAndAdminUsage() {
        var me = employee("Starrer");
        var doc = upload(me, "", "keep.txt", new byte[7]);
        assertThat(me.put("/api/drive/items/" + doc + "/star", Map.of()).status()).isEqualTo(204);
        assertThat(me.get("/api/drive/items").json().path("items").get(0).path("starred").asBoolean()).isTrue();
        var starred = me.get("/api/drive/starred").json();
        assertThat(starred.size()).isEqualTo(1);
        assertThat(starred.get(0).path("item").path("id").asString()).isEqualTo(doc);
        assertThat(employee("Other").put("/api/drive/items/" + doc + "/star", Map.of()).status()).isEqualTo(404);
        assertThat(me.delete("/api/drive/items/" + doc + "/star").status()).isEqualTo(204);
        assertThat(me.get("/api/drive/starred").json().size()).isZero();

        // 管理员看空间：每人一行，只有管理员能看
        assertThat(me.get("/api/admin/drive-usage").status()).isEqualTo(404);
        var usage = companyAdmin().get("/api/admin/drive-usage");
        assertThat(usage.status()).as(usage.body()).isEqualTo(200);
        JsonNode mine = null;
        for (var row : usage.json().path("rows")) {
            if (row.path("id").asString().equals(idOf(me))) {
                mine = row;
            }
        }
        assertThat(mine).isNotNull();
        assertThat(mine.path("type").asString()).isEqualTo("user");
        assertThat(mine.path("used").asLong()).isEqualTo(7);
        assertThat(usage.json().path("personal").asLong()).isGreaterThanOrEqualTo(7);
    }
}
