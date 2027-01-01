package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.activity.internal.ActivitySettled;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 个人网盘（ADR-0027）：文件夹、上传、改名移动、回收站、空间、分享、发到聊天、存到网盘 */
class DriveTests extends IntegrationTest {

    @Autowired
    private ApplicationContext context;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    DriveService service;

    private static String upload(ApiClient client, String parentId, String path, String name, int bytes) {
        var query = new StringBuilder("/api/drive/files?x=1");
        if (parentId != null) {
            query.append("&parentId=").append(parentId);
        }
        if (path != null) {
            query.append("&path=").append(URLEncoder.encode(path, StandardCharsets.UTF_8));
        }
        var res = client.upload(query.toString(), name, "application/octet-stream", new byte[bytes]);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static String folder(ApiClient client, String parentId, String name) {
        var body = new java.util.HashMap<String, Object>();
        body.put("name", name);
        body.put("parentId", parentId);
        var res = client.post("/api/drive/folders", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static List<String> names(JsonNode folder) {
        var names = new ArrayList<String>();
        folder.path("items").forEach(i -> names.add(i.path("name").asString()));
        return names;
    }

    private static JsonNode open(ApiClient client, String folderId) {
        var res = client.get("/api/drive/items" + (folderId == null ? "" : "?folder=" + folderId));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json();
    }

    @Test
    void foldersUploadsRenameAndMove() {
        var me = employee("Drive Me");
        var design = folder(me, null, "Design");
        var a = upload(me, design, null, "plan.pdf", 10);
        // 重名的文件自动加 (1)
        upload(me, design, null, "plan.pdf", 20);
        // 上传整个文件夹：里面的文件夹没有就建，有就用
        upload(me, design, "icons/small/a.png", "a.png", 5);
        upload(me, design, "icons/b.png", "b.png", 5);

        var root = open(me, null);
        assertThat(root.path("role").asString()).isEqualTo("owner");
        assertThat(names(root)).containsExactly("Design");
        assertThat(root.path("items").get(0).path("childCount").asInt()).isEqualTo(3);

        var inside = open(me, design);
        assertThat(names(inside)).containsExactly("icons", "plan (1).pdf", "plan.pdf");
        assertThat(inside.path("path").get(0).path("name").asString()).isEqualTo("Design");
        var icons = inside.path("items").get(0).path("id").asString();
        assertThat(names(open(me, icons))).containsExactly("small", "b.png");

        // 同一个文件夹里名字不能重（不分大小写）
        assertThat(me.post("/api/drive/folders", Map.of("name", "design")).status()).isEqualTo(409);
        assertThat(me.post("/api/drive/folders", Map.of("name", "a/b")).status()).isEqualTo(400);
        assertThat(me.put("/api/drive/items/" + a + "/name", Map.of("name", "plan (1).pdf")).status()).isEqualTo(409);
        var renamed = me.put("/api/drive/items/" + a + "/name", Map.of("name", "final.pdf"));
        assertThat(renamed.json().path("name").asString()).isEqualTo("final.pdf");

        // 移到最上层；文件夹不能移进自己里面
        var moved = me.put("/api/drive/items/" + a + "/parent", java.util.Collections.singletonMap("parentId", null));
        assertThat(moved.status()).as(moved.body()).isEqualTo(200);
        assertThat(names(open(me, null))).containsExactly("Design", "final.pdf");
        assertThat(me.put("/api/drive/items/" + design + "/parent", Map.of("parentId", icons)).status()).isEqualTo(400);

        var file = me.download("/api/drive/items/" + a + "/content?download=true");
        assertThat(file.statusCode()).isEqualTo(200);
        assertThat(file.body()).hasSize(10);

        // 别人看不到，也猜不到
        var stranger = employee("Stranger");
        assertThat(stranger.get("/api/drive/items?folder=" + design).status()).isEqualTo(404);
        assertThat(stranger.download("/api/drive/items/" + a + "/content").statusCode()).isEqualTo(404);
        assertThat(stranger.post("/api/drive/folders", Map.of("name", "x", "parentId", design)).status()).isEqualTo(404);
    }

    /** 两件事同时做，返回两个的状态码 */
    private static List<Integer> together(java.util.concurrent.Callable<Integer> a, java.util.concurrent.Callable<Integer> b)
        throws Exception {
        var start = new java.util.concurrent.CyclicBarrier(2);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> {
                start.await();
                return a.call();
            });
            var second = pool.submit(() -> {
                start.await();
                return b.call();
            });
            return List.of(first.get(20, java.util.concurrent.TimeUnit.SECONDS),
                second.get(20, java.util.concurrent.TimeUnit.SECONDS));
        }
    }

    /** 网页同时传两个文件：两个都在同一个还没有的文件夹里时，文件夹只建一个，两个文件都要传上 */
    @Test
    void twoFilesOfANewFolderUploadedTogetherShareIt() throws Exception {
        var me = employee("Drive Folder");
        for (int i = 0; i < 15; i++) {
            var name = "New " + i;
            var url = "/api/drive/files?path=" + URLEncoder.encode(name + "/", StandardCharsets.UTF_8);
            assertThat(together(
                () -> me.upload(url + "a.txt", "a.txt", "text/plain", new byte[3]).status(),
                () -> me.upload(url + "b.txt", "b.txt", "text/plain", new byte[3]).status())).containsOnly(201);
        }
        var root = open(me, null).path("items");
        assertThat(root).hasSize(15);
        root.forEach(f -> assertThat(f.path("childCount").asInt()).isEqualTo(2));
    }

    /** 同时把 A 移进 B、B 移进 A：只能成一个，不能绕成圈（绕成圈以后两个都从列表里消失） */
    @Test
    void twoFoldersMovedIntoEachOtherTogetherDoNotFormALoop() throws Exception {
        var me = employee("Drive Loop");
        for (int i = 0; i < 15; i++) {
            var a = folder(me, null, "A" + i);
            var b = folder(me, null, "B" + i);
            assertThat(together(
                () -> me.put("/api/drive/items/" + a + "/parent", Map.of("parentId", b)).status(),
                () -> me.put("/api/drive/items/" + b + "/parent", Map.of("parentId", a)).status()))
                .containsExactlyInAnyOrder(200, 400);
        }
        assertThat(open(me, null).path("items")).hasSize(15);
    }

    /** 剩 10 个字节，同时传两个 8 字节的：只能进一个 */
    @Test
    void twoFilesUploadedTogetherCannotBothTakeTheLastRoom() throws Exception {
        var admin = companyAdmin();
        for (int i = 0; i < 10; i++) {
            var me = employee("Drive Room " + i);
            admin.put("/api/admin/drive-quotas/" + idOf(me), Map.of("bytes", 10));
            assertThat(together(
                () -> me.upload("/api/drive/files", "a.txt", "text/plain", new byte[8]).status(),
                () -> me.upload("/api/drive/files", "b.txt", "text/plain", new byte[8]).status()))
                .containsExactlyInAnyOrder(201, 409);
        }
    }

    /** 新版本也占空间：两个文件同时传新版本，只剩一个的地方时只能成一个 */
    @Test
    void twoNewVersionsTogetherCannotBothTakeTheLastRoom() throws Exception {
        var admin = companyAdmin();
        for (int i = 0; i < 10; i++) {
            var me = employee("Version Room " + i);
            var a = upload(me, null, null, "a.txt", 1);
            var b = upload(me, null, null, "b.txt", 1);
            admin.put("/api/admin/drive-quotas/" + idOf(me), Map.of("bytes", 12));
            assertThat(together(
                () -> me.upload("/api/drive/items/" + a + "/versions", "a.txt", "text/plain", new byte[8]).status(),
                () -> me.upload("/api/drive/items/" + b + "/versions", "b.txt", "text/plain", new byte[8]).status()))
                .containsExactlyInAnyOrder(201, 409);
        }
    }

    /** 要传的文件夹和已有的文件同名：文件夹叫「名字 (1)」，一起传的都进这一个 */
    @Test
    void aFolderNamedLikeAFileStaysInOnePiece() {
        var me = employee("Drive Clash");
        upload(me, null, null, "assets", 3);
        upload(me, null, "assets/a.png", "a.png", 3);
        upload(me, null, "assets/b.png", "b.png", 3);
        upload(me, null, "assets/deep/c.png", "c.png", 3);
        var root = open(me, null);
        assertThat(names(root)).containsExactly("assets (1)", "assets");
        assertThat(names(open(me, root.path("items").get(0).path("id").asString()))).containsExactly("deep", "a.png", "b.png");
    }

    /** 自动加的序号不会让名字超过 200 个字，扩展名留着，表情不切成两半 */
    @Test
    void numberedNamesStayWithinTheLimit() {
        assertThat(DriveService.numbered("plan.pdf", 2)).isEqualTo("plan (2).pdf");
        assertThat(DriveService.numbered(".env", 1)).isEqualTo(".env (1)");
        assertThat(DriveService.numbered("a".repeat(196) + ".pdf", 12)).isEqualTo("a".repeat(191) + " (12).pdf").hasSize(200);
        assertThat(DriveService.numbered("a.".concat("b".repeat(198)), 1)).hasSize(200).endsWith(" (1)");
        var emoji = DriveService.numbered("a" + "😀".repeat(97) + "x.pdf", 1);
        assertThat(emoji.length()).isLessThanOrEqualTo(200);
        assertThat(emoji).endsWith("😀 (1).pdf");

        var me = employee("Drive Long");
        var name = "a".repeat(196) + ".pdf";
        var first = upload(me, null, null, name, 3);
        assertThat(me.delete("/api/drive/items/" + first).status()).isEqualTo(204);
        upload(me, null, null, name, 3);
        var back = me.post("/api/drive/trash/" + first + "/restore", Map.of()).json().path("name").asString();
        assertThat(back).hasSize(200).endsWith(" (1).pdf");
        // 能原样再存一次
        assertThat(me.put("/api/drive/items/" + first + "/name", Map.of("name", back)).status()).isEqualTo(200);
    }

    /** 改名、移动、恢复回来的和列表里的一样：里面有几项、收藏、分享给了谁 */
    @Test
    void changesReturnTheItemAsListed() {
        var me = employee("Drive Same");
        var amy = employee("Same Amy");
        var box = folder(me, null, "Box");
        var project = folder(me, null, "Project");
        upload(me, project, null, "a.txt", 3);
        upload(me, project, null, "b.txt", 3);
        assertThat(me.put("/api/drive/items/" + project + "/star", Map.of()).status()).isEqualTo(204);
        assertThat(me.put("/api/drive/items/" + project + "/shares", Map.of("entries",
            List.of(Map.of("type", "user", "id", idOf(amy), "role", "editor")), "notifyPeople", false)).status()).isEqualTo(200);

        var renamed = me.put("/api/drive/items/" + project + "/name", Map.of("name", "Project 2")).json();
        var moved = me.put("/api/drive/items/" + project + "/parent", Map.of("parentId", box)).json();
        assertThat(me.delete("/api/drive/items/" + project).status()).isEqualTo(204);
        var restored = me.post("/api/drive/trash/" + project + "/restore", Map.of()).json();
        for (var item : List.of(renamed, moved, restored)) {
            assertThat(item.path("name").asString()).isEqualTo("Project 2");
            assertThat(item.path("childCount").asInt()).isEqualTo(2);
            assertThat(item.path("starred").asBoolean()).isTrue();
            assertThat(item.path("shares").size()).isEqualTo(1);
        }
        // 能编辑的同事改名：回的是他自己的收藏，看不到分享给了谁
        var byAmy = amy.put("/api/drive/items/" + project + "/name", Map.of("name", "Project 3")).json();
        assertThat(byAmy.path("childCount").asInt()).isEqualTo(2);
        assertThat(byAmy.path("starred").asBoolean()).isFalse();
        assertThat(byAmy.path("shares").size()).isZero();
    }

    /** 建、移动、恢复都不能超过 20 层；恢复时原来的地方太深了就放最上层 */
    @Test
    void movingAndRestoringKeepWithinTwentyLevels() {
        var me = employee("Drive Deep");
        var chain = new ArrayList<String>();
        for (int i = 1; i <= 20; i++) {
            chain.add(folder(me, chain.isEmpty() ? null : chain.getLast(), "L" + i));
        }
        var single = folder(me, null, "Single");
        var tooDeep = me.put("/api/drive/items/" + single + "/parent", Map.of("parentId", chain.get(19)));
        assertThat(tooDeep.status()).isEqualTo(400);
        assertThat(tooDeep.code()).isEqualTo("drive_too_deep");
        assertThat(me.put("/api/drive/items/" + single + "/parent", Map.of("parentId", chain.get(18))).status()).isEqualTo(200);
        // 整棵一起算：里面还有一层的，放进第 19 层就是 21 层
        var outer = folder(me, null, "Outer");
        var inner = folder(me, outer, "Inner");
        assertThat(me.put("/api/drive/items/" + outer + "/parent", Map.of("parentId", chain.get(18))).status()).isEqualTo(400);
        // 文件不算一层
        var file = upload(me, null, null, "note.txt", 3);
        assertThat(me.put("/api/drive/items/" + file + "/parent", Map.of("parentId", chain.get(19))).status()).isEqualTo(200);

        assertThat(me.delete("/api/drive/items/" + inner).status()).isEqualTo(204);
        assertThat(me.put("/api/drive/items/" + outer + "/parent", Map.of("parentId", chain.get(18))).status()).isEqualTo(200);
        assertThat(me.post("/api/drive/trash/" + inner + "/restore", Map.of()).status()).isEqualTo(200);
        assertThat(names(open(me, null))).contains("Inner");
    }

    @Test
    void sharingWithPeopleDepartmentsAndTeams() {
        var owner = employee("Owner");
        var amy = employee("Amy");
        var bob = employee("Bob");
        var carol = employee("Carol");
        var stranger = employee("Stranger");
        var amyId = idOf(amy);
        var carolId = idOf(carol);
        var project = folder(owner, null, "Project");
        var doc = upload(owner, project, null, "doc.txt", 4);

        // 只有给 Amy 看
        var shared = owner.put("/api/drive/items/" + project + "/shares", Map.of(
            "entries", List.of(Map.of("type", "user", "id", amyId, "role", "viewer")), "notifyPeople", true));
        assertThat(shared.status()).as(shared.body()).isEqualTo(200);
        assertThat(shared.json().get(0).path("name").asString()).isEqualTo("Amy");

        var mine = amy.get("/api/drive/shared").json();
        assertThat(mine.size()).isEqualTo(1);
        assertThat(mine.get(0).path("item").path("name").asString()).isEqualTo("Project");
        assertThat(mine.get(0).path("role").asString()).isEqualTo("viewer");
        var view = open(amy, project);
        assertThat(view.path("role").asString()).isEqualTo("viewer");
        assertThat(names(view)).containsExactly("doc.txt");
        // 分享的列表只有主人看得到
        assertThat(view.path("items").get(0).path("shares").size()).isZero();
        assertThat(amy.download("/api/drive/items/" + doc + "/content").statusCode()).isEqualTo(200);
        // 查看的人不能传、不能改、不能删、不能再分享
        assertThat(amy.upload("/api/drive/files?parentId=" + project, "x.txt", "text/plain", new byte[1]).status())
            .isEqualTo(403);
        assertThat(amy.put("/api/drive/items/" + doc + "/name", Map.of("name", "y.txt")).status()).isEqualTo(403);
        assertThat(amy.delete("/api/drive/items/" + doc).status()).isEqualTo(403);
        assertThat(amy.get("/api/drive/items/" + project + "/shares").status()).isEqualTo(403);
        assertThat(stranger.get("/api/drive/items?folder=" + project).status()).isEqualTo(404);

        // 「动态」里有一条：Owner 分享了 Project
        ActivitySettled.await(context);
        var activity = amy.get("/api/activity").json().path("items");
        assertThat(activity.get(0).path("kind").asString()).isEqualTo("file_shared");
        assertThat(activity.get(0).path("file").path("name").asString()).isEqualTo("Project");
        assertThat(activity.get(0).path("actor").path("displayName").asString()).isEqualTo("Owner");

        // 团队可以编辑：Bob 能往里传，空间算主人的
        var teamId = createTeam("Drive team", owner, bob);
        var department = UUID.randomUUID();
        jdbc.sql("INSERT INTO departments (id, company_id, name_zh) VALUES (:id, :company, :name)")
            .param("id", department).param("company", accounts.companyOf(UUID.fromString(carolId)))
            .param("name", "网盘测试部 " + department.toString().substring(0, 6)).update();
        // 这个不是 Carol 的主部门（V92），一样看得到
        jdbc.sql("INSERT INTO user_more_departments (user_id, department_id) VALUES (:id, :d)").param("d", department)
            .param("id", UUID.fromString(carolId)).update();
        var again = owner.put("/api/drive/items/" + project + "/shares", Map.of("entries", List.of(
            Map.of("type", "user", "id", amyId, "role", "viewer"),
            Map.of("type", "team", "id", teamId, "role", "editor"),
            Map.of("type", "department", "id", department.toString(), "role", "viewer"))));
        assertThat(again.status()).as(again.body()).isEqualTo(200);
        assertThat(again.json().size()).isEqualTo(3);
        var before = owner.get("/api/drive/usage").json().path("used").asLong();
        var fromBob = upload(bob, project, null, "bob.txt", 7);
        assertThat(owner.get("/api/drive/usage").json().path("used").asLong()).isEqualTo(before + 7);
        assertThat(names(open(owner, project))).containsExactly("bob.txt", "doc.txt");
        assertThat(bob.put("/api/drive/items/" + fromBob + "/name", Map.of("name", "bob2.txt")).status()).isEqualTo(200);
        // 编辑的人也不能移动、不能分享
        assertThat(bob.put("/api/drive/items/" + fromBob + "/parent", Map.of()).status()).isEqualTo(403);
        assertThat(open(carol, project).path("role").asString()).isEqualTo("viewer");

        // 别的公司的人、我不在的团队不能分享
        var outsider = accounts.elsewhere("drive-other", uniqueEmail("out"), "Outsider");
        assertThat(owner.put("/api/drive/items/" + project + "/shares", Map.of("entries", List.of(
            Map.of("type", "user", "id", outsider.toString(), "role", "viewer")))).status()).isEqualTo(400);
        var otherTeam = createTeam("Not mine", null, stranger);
        assertThat(owner.put("/api/drive/items/" + project + "/shares", Map.of("entries", List.of(
            Map.of("type", "team", "id", otherTeam, "role", "viewer")))).status()).isEqualTo(400);

        // 找分享对象：同事、部门、我在的团队
        var targets = owner.get("/api/drive/share-targets?query=" + URLEncoder.encode("网盘测试部", StandardCharsets.UTF_8));
        assertThat(targets.json().path("departments").size()).isEqualTo(1);

        // 取消分享以后就看不到了
        owner.put("/api/drive/items/" + project + "/shares", Map.of("entries", List.of()));
        assertThat(amy.get("/api/drive/items?folder=" + project).status()).isEqualTo(404);
        assertThat(amy.get("/api/drive/shared").json().size()).isZero();
        ActivitySettled.await(context);
        assertThat(amy.get("/api/activity").json().path("items").size()).isZero();
    }

    @Test
    void trashRestorePurgeAndQuota() {
        var me = employee("Trash Me");
        var box = folder(me, null, "Box");
        var inside = upload(me, box, null, "inside.bin", 100);
        upload(me, null, null, "top.bin", 50);
        assertThat(me.get("/api/drive/usage").json().path("used").asLong()).isEqualTo(150);

        assertThat(me.delete("/api/drive/items/" + box).status()).isEqualTo(204);
        assertThat(names(open(me, null))).containsExactly("top.bin");
        // 里面的跟着藏起来，但空间还占着
        assertThat(me.download("/api/drive/items/" + inside + "/content").statusCode()).isEqualTo(404);
        var usage = me.get("/api/drive/usage").json();
        assertThat(usage.path("used").asLong()).isEqualTo(150);
        assertThat(usage.path("trash").asLong()).isEqualTo(100);
        var trash = me.get("/api/drive/trash").json();
        assertThat(trash.size()).isEqualTo(1);
        assertThat(trash.get(0).path("bytes").asLong()).isEqualTo(100);
        assertThat(trash.get(0).path("descendants").asInt()).isEqualTo(1);

        // 恢复时原来的名字被占了就改名
        folder(me, null, "Box");
        var restored = me.post("/api/drive/trash/" + box + "/restore", Map.of());
        assertThat(restored.json().path("name").asString()).isEqualTo("Box (1)");
        assertThat(me.download("/api/drive/items/" + inside + "/content").statusCode()).isEqualTo(200);

        me.delete("/api/drive/items/" + box);
        assertThat(me.delete("/api/drive/trash/" + box).status()).isEqualTo(204);
        assertThat(me.get("/api/drive/usage").json().path("used").asLong()).isEqualTo(50);
        assertThat(me.get("/api/drive/trash").json().size()).isZero();

        // 放满 30 天的自动删掉
        var old = upload(me, null, null, "old.bin", 10);
        me.delete("/api/drive/items/" + old);
        jdbc.sql("UPDATE drive_items SET deleted_at = now() - interval '31 days' WHERE id = :id")
            .param("id", UUID.fromString(old)).update();
        service.purgeExpired();
        assertThat(me.get("/api/drive/trash").json().size()).isZero();

        // 管理员调空间：不够了传不上去
        var admin = companyAdmin();
        var meId = idOf(me);
        assertThat(me.put("/api/admin/drive-quotas/" + meId, Map.of("bytes", 1)).status()).isEqualTo(404);
        var set = admin.put("/api/admin/drive-quotas/" + meId, Map.of("bytes", 60));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(set.json().path("quota").asLong()).isEqualTo(60);
        var full = me.upload("/api/drive/files", "big.bin", "application/octet-stream", new byte[20]);
        assertThat(full.status()).isEqualTo(409);
        assertThat(full.code()).isEqualTo("drive_full");
        var outsider = accounts.elsewhere("drive-other", uniqueEmail("out"), "Outsider");
        assertThat(admin.get("/api/admin/drive-quotas/" + outsider).status()).isEqualTo(404);
        var back = admin.put("/api/admin/drive-quotas/" + meId, java.util.Collections.singletonMap("bytes", null));
        assertThat(back.json().path("quota").asLong()).isEqualTo(service.defaultQuota());
    }

    @Test
    void sendToChatAndSaveFromChat() {
        var me = employee("Sender");
        var amy = employee("Receiver");
        var outsider = employee("Outsider");
        var chat = me.post("/api/chats", Map.of("userIds", List.of(idOf(amy)))).json().path("id").asString();
        var file = upload(me, null, null, "report.pdf", 30);

        var attached = me.post("/api/drive/items/" + file + "/attachment", Map.of("conversationId", chat));
        assertThat(attached.status()).as(attached.body()).isEqualTo(201);
        var attachmentId = attached.json().path("id").asString();
        var sent = me.post("/api/conversations/" + chat + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "", "attachmentIds", List.of(attachmentId)));
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);
        assertThat(outsider.post("/api/drive/items/" + file + "/attachment", Map.of("conversationId", chat)).status())
            .isEqualTo(404);
        // 不在的会话发不进去
        var other = outsider.post("/api/chats", Map.of("userIds", List.of(idOf(amy)))).json().path("id").asString();
        assertThat(me.post("/api/drive/items/" + file + "/attachment", Map.of("conversationId", other)).status())
            .isEqualTo(404);

        // 收到的人存一份到自己的网盘
        var saved = amy.post("/api/drive/saved", Map.of("attachmentId", attachmentId));
        assertThat(saved.status()).as(saved.body()).isEqualTo(201);
        assertThat(names(open(amy, null))).containsExactly("report.pdf");
        assertThat(amy.get("/api/drive/usage").json().path("used").asLong()).isEqualTo(30);
        assertThat(outsider.post("/api/drive/saved", Map.of("attachmentId", attachmentId)).status()).isEqualTo(404);
    }
}
