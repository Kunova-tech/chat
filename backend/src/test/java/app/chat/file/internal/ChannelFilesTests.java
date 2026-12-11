package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 文件第三期（ADR-0028）：频道文件库、团队空间、预览、打包下载、最近打开、按名字找 */
class ChannelFilesTests extends IntegrationTest {

    private static String defaultChannel(ApiClient client, String teamId) {
        for (var c : client.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static String upload(ApiClient client, String channelId, String parentId, String name, byte[] content) {
        var query = new StringBuilder("/api/drive/files?x=1");
        if (channelId != null) {
            query.append("&channelId=").append(channelId);
        }
        if (parentId != null) {
            query.append("&parentId=").append(parentId);
        }
        var res = client.upload(query.toString(), name, "application/octet-stream", content);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static String folder(ApiClient client, String channelId, String parentId, String name) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("parentId", parentId);
        body.put("channelId", channelId);
        var res = client.post("/api/drive/folders", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static List<String> names(JsonNode folder) {
        var names = new ArrayList<String>();
        folder.path("items").forEach(i -> names.add(i.path("name").asString()));
        return names;
    }

    @Test
    void channelMembersShareALibrary() {
        var leader = employee("Leader");
        var amy = employee("Amy");
        var bob = employee("Bob");
        var stranger = employee("Stranger");
        var teamId = createTeam("Files", leader, amy, bob);
        var channel = defaultChannel(leader, teamId);

        var design = folder(amy, channel, null, "Design");
        var plan = upload(amy, channel, null, "plan.txt", new byte[10]);
        upload(bob, channel, design, "logo.png", new byte[5]);

        var lib = bob.get("/api/drive/channels/" + channel + "/items");
        assertThat(lib.status()).as(lib.body()).isEqualTo(200);
        assertThat(names(lib.json())).containsExactly("Design", "plan.txt");
        assertThat(lib.json().path("role").asString()).isEqualTo("editor");
        assertThat(lib.json().path("channel").path("teamId").asString()).isEqualTo(teamId);
        // 谁传的：id → 名字
        assertThat(lib.json().path("people").path(amy.get("/api/me").json().path("id").asString()).asString()).isEqualTo("Amy");
        assertThat(leader.get("/api/drive/channels/" + channel + "/items").json().path("role").asString())
            .isEqualTo("owner");
        var inside = bob.get("/api/drive/items?folder=" + design).json();
        assertThat(names(inside)).containsExactly("logo.png");
        assertThat(inside.path("channel").path("id").asString()).isEqualTo(channel);

        // 不在团队里的人看不到，也传不进去
        assertThat(stranger.get("/api/drive/channels/" + channel + "/items").status()).isEqualTo(404);
        assertThat(stranger.get("/api/drive/items?folder=" + design).status()).isEqualTo(404);
        assertThat(stranger.download("/api/drive/items/" + plan + "/content").statusCode()).isEqualTo(404);
        assertThat(stranger.upload("/api/drive/files?channelId=" + channel, "x.txt", "text/plain", new byte[1]).status())
            .isEqualTo(404);

        // 频道成员都能改名、在库里移动；不能移到自己的网盘，也不能分享出去
        assertThat(bob.put("/api/drive/items/" + plan + "/name", Map.of("name", "plan-v2.txt")).status()).isEqualTo(200);
        assertThat(bob.put("/api/drive/items/" + plan + "/parent", Map.of("parentId", design)).status()).isEqualTo(200);
        var mine = bob.post("/api/drive/folders", Map.of("name", "Mine")).json().path("id").asString();
        assertThat(bob.put("/api/drive/items/" + plan + "/parent", Map.of("parentId", mine)).status()).isEqualTo(400);
        assertThat(leader.put("/api/drive/items/" + plan + "/shares", Map.of("entries", List.of())).code())
            .isEqualTo("drive_channel_no_share");

        // 删别人传的要团队负责人；删掉的进删的人的回收站，空间算团队的、不算个人的
        assertThat(bob.delete("/api/drive/items/" + plan).status()).isEqualTo(403);
        assertThat(amy.delete("/api/drive/items/" + plan).status()).isEqualTo(204);
        var trash = amy.get("/api/drive/trash").json();
        assertThat(trash.get(0).path("item").path("id").asString()).isEqualTo(plan);
        assertThat(trash.get(0).path("channel").path("id").asString()).isEqualTo(channel);
        assertThat(bob.get("/api/drive/trash").json()).isEmpty();
        assertThat(bob.post("/api/drive/trash/" + plan + "/restore", Map.of()).status()).isEqualTo(404);
        assertThat(amy.post("/api/drive/trash/" + plan + "/restore", Map.of()).status()).isEqualTo(200);
        assertThat(amy.get("/api/drive/usage").json().path("used").asLong()).isZero();
        assertThat(leader.delete("/api/drive/items/" + plan).status()).isEqualTo(204);
        assertThat(leader.get("/api/drive/trash").json().get(0).path("item").path("id").asString()).isEqualTo(plan);

        // 左栏的团队文件：我在的频道和每个有几项，团队空间
        var teams = amy.get("/api/drive/teams").json();
        JsonNode team = null;
        for (var t : teams) {
            if (t.path("id").asString().equals(teamId)) {
                team = t;
            }
        }
        assertThat(team).isNotNull();
        assertThat(team.path("channels").get(0).path("count").asInt()).isEqualTo(1);
        assertThat(team.path("usage").path("used").asLong()).isEqualTo(15);
        assertThat(team.path("usage").path("quota").asLong()).isEqualTo(20L * 1024 * 1024 * 1024);
    }

    @Test
    void teamQuotaIsSetByAdmins() {
        var leader = employee("Leader");
        var amy = employee("Amy");
        var teamId = createTeam("Quota", leader, amy);
        var channel = defaultChannel(leader, teamId);
        upload(amy, channel, null, "a.bin", new byte[60]);

        assertThat(amy.put("/api/admin/drive-team-quotas/" + teamId, Map.of("bytes", 100)).status()).isEqualTo(404);
        var admin = companyAdmin();
        var set = admin.put("/api/admin/drive-team-quotas/" + teamId, Map.of("bytes", 100));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(set.json().path("used").asLong()).isEqualTo(60);
        var full = amy.upload("/api/drive/files?channelId=" + channel, "b.bin", "application/octet-stream", new byte[50]);
        assertThat(full.code()).isEqualTo("drive_team_full");
        // 个人网盘不受影响
        upload(amy, null, null, "b.bin", new byte[50]);
        admin.put("/api/admin/drive-team-quotas/" + teamId, java.util.Collections.singletonMap("bytes", null));
        upload(amy, channel, null, "b.bin", new byte[50]);
    }

    @Test
    void previewZipRecentAndSearch() throws IOException {
        var leader = employee("Leader");
        var amy = employee("Amy");
        var stranger = employee("Stranger");
        var teamId = createTeam("Preview", leader, amy);
        var channel = defaultChannel(leader, teamId);
        var token = "zq" + java.util.UUID.randomUUID().toString().substring(0, 6);

        var pdf = upload(amy, null, null, token + "-report.pdf", "%PDF-1.4 test".getBytes());
        var txt = upload(amy, null, null, "notes.txt", new byte[3]);
        var docx = upload(amy, null, null, "spec.docx", new byte[4]);
        var album = amy.post("/api/drive/folders", Map.of("name", "Album")).json().path("id").asString();
        upload(amy, null, album, "a.txt", "aaa".getBytes());
        upload(amy, null, album, "b.txt", "bb".getBytes());
        amy.post("/api/drive/folders", Map.of("name", "Empty", "parentId", album));
        upload(leader, channel, null, token + "-team.xlsx", new byte[2]);

        // 预览：PDF 直接给，别的 415，Office 要转换服务（测试里没有，503）
        var preview = amy.download("/api/drive/items/" + pdf + "/preview");
        assertThat(preview.statusCode()).isEqualTo(200);
        assertThat(new String(preview.body())).startsWith("%PDF");
        assertThat(amy.get("/api/drive/items/" + txt + "/preview").code()).isEqualTo("drive_no_preview");
        assertThat(amy.get("/api/drive/items/" + docx + "/preview").code()).isEqualTo("preview_unavailable");
        assertThat(stranger.download("/api/drive/items/" + pdf + "/preview").statusCode()).isEqualTo(404);

        // 打包：文件夹连同里面的，空文件夹也在
        var zip = amy.download("/api/drive/zip?ids=" + album + "&ids=" + txt);
        assertThat(zip.statusCode()).isEqualTo(200);
        var entries = new ArrayList<String>();
        try (var in = new ZipInputStream(new ByteArrayInputStream(zip.body()))) {
            for (var e = in.getNextEntry(); e != null; e = in.getNextEntry()) {
                entries.add(e.getName());
            }
        }
        assertThat(entries).containsExactlyInAnyOrder("Album/Empty/", "Album/a.txt", "Album/b.txt", "notes.txt");
        assertThat(stranger.download("/api/drive/zip?ids=" + album).statusCode()).isEqualTo(404);

        // 最近打开
        assertThat(amy.post("/api/drive/items/" + pdf + "/opened", Map.of()).status()).isEqualTo(204);
        var recent = amy.get("/api/drive/recent").json();
        assertThat(recent.get(0).path("item").path("id").asString()).isEqualTo(pdf);
        assertThat(recent.get(0).path("place").path("kind").asString()).isEqualTo("mine");
        assertThat(stranger.post("/api/drive/items/" + pdf + "/opened", Map.of()).status()).isEqualTo(404);

        // 按名字找：我的、频道里的都找得到，别人找不到
        var found = amy.get("/api/drive/search?q=" + token).json();
        var kinds = new ArrayList<String>();
        found.forEach(f -> kinds.add(f.path("place").path("kind").asString()));
        assertThat(kinds).containsExactlyInAnyOrder("mine", "channel");
        assertThat(stranger.get("/api/drive/search?q=" + token).json()).isEmpty();
    }
}
