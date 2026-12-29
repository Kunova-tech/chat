package app.chat.file;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.FakeOffice;
import app.chat.support.IntegrationTest;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.json.JsonMapper;

/** 在聊天里编辑文件、版本（ADR-0039） */
class FileEditTests extends IntegrationTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Autowired
    JdbcClient jdbc;

    private record Chat(ApiClient amy, String amyId, ApiClient ben, String benId, ApiClient stranger, String id) {
    }

    private Chat chat() {
        var amy = signedUp(uniqueEmail("amy"), "Amy");
        var ben = signedUp(uniqueEmail("ben"), "Ben");
        var stranger = signedUp(uniqueEmail("cat"), "Cat");
        var benId = ben.get("/api/me").json().path("id").asString();
        return new Chat(amy, amy.get("/api/me").json().path("id").asString(), ben, benId, stranger,
            amy.post("/api/chats", Map.of("userIds", List.of(benId))).json().path("id").asString());
    }

    private static String[] send(ApiClient from, String chat, String name, byte[] content) {
        var id = from.upload("/api/conversations/" + chat + "/attachments", name, "application/octet-stream", content)
            .json().path("id").asString();
        var sent = from.post("/api/conversations/" + chat + "/messages", Map.of("clientMsgId", UUID.randomUUID().toString(),
            "body", "", "attachmentIds", List.of(id)));
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);
        return new String[] {id, sent.json().path("id").asString()};
    }

    private static byte[] book(String value) throws Exception {
        try (var book = new XSSFWorkbook()) {
            book.createSheet("明细").createRow(0).createCell(0).setCellValue(value);
            var out = new ByteArrayOutputStream();
            book.write(out);
            return out.toByteArray();
        }
    }

    private static String token(Map<String, Object> claims, String secret) throws Exception {
        var b64 = Base64.getUrlEncoder().withoutPadding();
        var content = b64.encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8)) + "."
            + b64.encodeToString(JSON.writeValueAsBytes(claims));
        var mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return content + "." + b64.encodeToString(mac.doFinal(content.getBytes(StandardCharsets.UTF_8)));
    }

    /** 文档服务器说：这一场改完了 */
    private ApiClient.Response saved(String key, String editor, byte[] content) throws Exception {
        var path = "/cache/files/data/" + UUID.randomUUID() + "/output.xlsx";
        FakeOffice.put(path, content);
        return client().post("/api/office/callback", Map.of("token", token(Map.of("status", 2, "key", key,
            "url", "http://somewhere-else.example" + path + "?md5=x", "users", List.of(editor)), FakeOffice.SECRET)));
    }

    @Test
    void savingInTheEditorAddsAVersionAndQuotesKeepTheirs() throws Exception {
        var t = chat();
        var file = send(t.amy(), t.id(), "补货.xlsx", book("8"));
        var url = "/api/files/" + file[0];
        t.amy().get(url + "/sheets");
        var quoted = t.ben().post("/api/conversations/" + t.id() + "/messages", Map.of("clientMsgId", UUID.randomUUID().toString(),
            "body", "够吗", "fileQuote", Map.of("attachmentId", file[0], "sheet", "明细", "cell", "A1")));
        assertThat(quoted.json().path("fileQuote").path("version").asInt()).isEqualTo(1);

        var opened = t.ben().post(url + "/editor", Map.of("mobile", true, "dark", false, "lang", "zh"));
        assertThat(opened.status()).as(opened.body()).isEqualTo(200);
        var config = opened.json().path("config");
        assertThat(config.path("type").asString()).isEqualTo("mobile");
        assertThat(config.path("documentType").asString()).isEqualTo("cell");
        assertThat(config.path("editorConfig").path("user").path("name").asString()).isEqualTo("Ben");
        var key = config.path("document").path("key").asString();
        // 两个人打开的是同一场
        assertThat(t.amy().post(url + "/editor", Map.of("mobile", false, "dark", false)).json().path("config")
            .path("document").path("key").asString()).isEqualTo(key);
        // 文档服务器不登录，凭地址里的签名取文件
        var link = config.path("document").path("url").asString();
        assertThat(link).startsWith("http://backend.test/api/office/file?token=");
        assertThat(client().get(link.substring("http://backend.test".length())).status()).isEqualTo(200);
        assertThat(client().get("/api/office/file?token=" + config.path("token").asString()).status()).isEqualTo(404);

        var changed = book("12");
        assertThat(saved(key, t.benId(), changed).json().path("error").asInt()).isZero();
        // 重发一次不会多一版
        assertThat(saved(key, t.benId(), changed).json().path("error").asInt()).isZero();
        var history = t.amy().get(url + "/versions").json();
        assertThat(history.path("version").asInt()).isEqualTo(2);
        assertThat(history.path("canEdit").asBoolean()).isTrue();
        assertThat(history.path("versions")).hasSize(2);
        assertThat(history.path("versions").get(0).path("byName").asString()).isEqualTo("Ben");
        assertThat(history.path("versions").get(1).path("byName").asString()).isEqualTo("Amy");

        // 消息带上新的版本号，占一个新号
        var message = message(t.amy(), t.id(), file[1]);
        assertThat(message.node().path("attachments").get(0).path("version").asInt()).isEqualTo(2);
        assertThat(message.node().path("attachments").get(0).path("editedBy").asString()).isEqualTo(t.benId());
        assertThat(message.node().path("updatedSeq").asLong()).isGreaterThan(message.node().path("seq").asLong());
        assertThat(message.node().path("editedAt").isNull()).isTrue();

        assertThat(t.amy().get(url + "/sheets").body()).contains("\"12\"");
        assertThat(t.amy().get(url + "/sheets?version=1").body()).contains("\"8\"").doesNotContain("\"12\"");
        assertThat(t.amy().get(url + "/sheets?version=9").status()).isEqualTo(404);

        // 恢复第一版：成了第三版
        var restored = t.amy().post(url + "/versions/1/restore", Map.of());
        assertThat(restored.status()).as(restored.body()).isEqualTo(200);
        assertThat(restored.json().path("version").asInt()).isEqualTo(3);
        assertThat(t.ben().get(url + "/sheets").body()).contains("\"8\"");

        // 撤回：每一版的文件都从硬盘上删掉
        var keys = jdbc.sql("""
                SELECT object_key FROM attachments WHERE id = :id
                UNION ALL SELECT object_key FROM attachment_versions WHERE attachment_id = :id
                """).param("id", UUID.fromString(file[0])).query(String.class).list();
        assertThat(keys).hasSize(3).allMatch(FileEditTests::onDisk);
        assertThat(t.amy().delete("/api/messages/" + file[1]).status()).isLessThan(300);
        assertThat(keys).noneMatch(FileEditTests::onDisk);
        // 改到一半撤回了：收下，丢掉
        assertThat(saved(key, t.benId(), book("99")).json().path("error").asInt()).isZero();
    }

    private static boolean onDisk(String key) {
        try (var files = Files.walk(Path.of("build/test-files"))) {
            return files.anyMatch(p -> p.toString().replace('\\', '/').endsWith(key.replace('\\', '/')));
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    private record JsonNodeHolder(tools.jackson.databind.JsonNode node) {
    }

    private static JsonNodeHolder message(ApiClient who, String chat, String id) {
        for (var m : who.get("/api/conversations/" + chat + "/messages").json().path("messages")) {
            if (m.path("id").asString().equals(id)) {
                return new JsonNodeHolder(m);
            }
        }
        throw new AssertionError("message not found");
    }

    @Test
    void onlyMembersEditAndOnlyTheDocumentServerSaves() throws Exception {
        var t = chat();
        var file = send(t.amy(), t.id(), "a.xlsx", book("1"));
        var zip = send(t.amy(), t.id(), "a.zip", book("1"));
        var url = "/api/files/" + file[0];
        var body = Map.<String, Object>of("mobile", false, "dark", false);
        assertThat(t.stranger().post(url + "/editor", body).status()).isEqualTo(404);
        assertThat(t.stranger().get(url + "/versions").status()).isEqualTo(404);
        assertThat(t.stranger().post(url + "/versions/1/restore", Map.of()).status()).isEqualTo(404);
        assertThat(t.amy().post("/api/files/" + zip[0] + "/editor", body).status()).isEqualTo(415);
        assertThat(t.amy().get("/api/files/" + zip[0] + "/versions").json().path("canEdit").asBoolean()).isFalse();

        var claims = Map.<String, Object>of("status", 2, "key", file[0] + "_1", "url", "http://x/cache/files/a", "users", List.of());
        assertThat(client().post("/api/office/callback", Map.of("token", token(claims, "wrong-secret"))).status()).isEqualTo(401);
        assertThat(client().post("/api/office/callback", claims).status()).isEqualTo(401);
        // 取不到、路径不对、内容不是文档：没存成，文件不变
        assertThat(client().post("/api/office/callback", Map.of("token", token(claims, FakeOffice.SECRET)))
            .json().path("error").asInt()).isEqualTo(1);
        var elsewhere = Map.<String, Object>of("status", 2, "key", file[0] + "_1", "url", "http://x/admin", "users", List.of());
        assertThat(client().post("/api/office/callback", Map.of("token", token(elsewhere, FakeOffice.SECRET)))
            .json().path("error").asInt()).isEqualTo(1);
        assertThat(saved(file[0] + "_1", t.amyId(), "<html>error".getBytes(StandardCharsets.UTF_8))
            .json().path("error").asInt()).isEqualTo(1);
        assertThat(t.amy().get(url + "/versions").json().path("version").asInt()).isEqualTo(1);
    }

    /** 「文件」页里的：同一套编辑器，存成网盘文件的新的一版 */
    @Test
    void driveFilesAreEditedByThoseWhoMay() throws Exception {
        var t = chat();
        var made = t.amy().upload("/api/drive/files", "补货.xlsx", "application/octet-stream", book("8"));
        assertThat(made.status()).as(made.body()).isEqualTo(201);
        var url = "/api/drive/items/" + made.json().path("id").asString();
        var body = Map.<String, Object>of("mobile", false, "dark", false);
        var share = "/api/drive/items/" + made.json().path("id").asString() + "/shares";
        assertThat(t.amy().get("/api/editor").json().path("url").isNull()).isFalse();
        assertThat(client().get("/api/editor").status()).isEqualTo(401);

        // 看不到 404，只能看的打开是只读的，给了编辑就能改；不是那几种文件 415
        assertThat(t.ben().post(url + "/editor", body).status()).isEqualTo(404);
        t.amy().put(share, Map.of("entries", List.of(Map.of("type", "user", "id", t.benId(), "role", "viewer"))));
        var looking = t.ben().post(url + "/editor", body).json();
        assertThat(looking.path("locked").asString()).isEqualTo("viewer");
        assertThat(looking.path("config").path("editorConfig").path("mode").asString()).isEqualTo("view");
        for (var right : List.of("edit", "fillForms", "comment", "review")) {
            assertThat(looking.path("config").path("document").path("permissions").path(right).asBoolean(true)).as(right).isFalse();
        }
        assertThat(t.ben().get(url + "/versions").json().path("canEditOnline").asBoolean()).isFalse();
        t.amy().put(share, Map.of("entries", List.of(Map.of("type", "user", "id", t.benId(), "role", "editor"))));
        assertThat(t.ben().get(url + "/versions").json().path("canEditOnline").asBoolean()).isTrue();
        var zip = t.amy().upload("/api/drive/files", "a.zip", "application/octet-stream", book("1")).json().path("id").asString();
        assertThat(t.amy().post("/api/drive/items/" + zip + "/editor", body).status()).isEqualTo(415);
        assertThat(t.amy().get("/api/drive/items/" + zip + "/versions").json().path("canEditOnline").asBoolean()).isFalse();

        var opened = t.ben().post(url + "/editor", body);
        assertThat(opened.status()).as(opened.body()).isEqualTo(200);
        assertThat(opened.json().path("locked").isNull()).isTrue();
        assertThat(opened.json().path("config").path("editorConfig").path("mode").asString()).isEqualTo("edit");
        var document = opened.json().path("config").path("document");
        var key = document.path("key").asString();
        var link = document.path("url").asString().substring("http://backend.test".length());
        assertThat(client().get(link).status()).isEqualTo(200);

        var changed = book("12");
        assertThat(saved(key, t.benId(), changed).json().path("error").asInt()).isZero();
        assertThat(saved(key, t.benId(), changed).json().path("error").asInt()).isZero();
        var history = t.amy().get(url + "/versions").json();
        assertThat(history.path("current").asInt()).isEqualTo(2);
        assertThat(history.path("versions").get(0).path("byName").asString()).isEqualTo("Ben");
        assertThat(t.amy().download(url + "/content").body()).isEqualTo(changed);
        // 那一场的取文件地址还是取当时那一版
        assertThat(client().get(link).status()).isEqualTo(200);

        // 改到一半进了回收站：照样存，恢复后是改好的
        var again = t.amy().post(url + "/editor", body).json().path("config").path("document").path("key").asString();
        assertThat(again).isNotEqualTo(key);
        assertThat(t.amy().delete(url).status()).isLessThan(300);
        assertThat(saved(again, t.amyId(), book("30")).json().path("error").asInt()).isZero();
        assertThat(t.amy().post(url.replace("/items/", "/trash/") + "/restore", Map.of()).status()).isLessThan(300);
        assertThat(t.amy().get(url + "/versions").json().path("current").asInt()).isEqualTo(3);
    }

    @Test
    void oldVersionsAreClearedExceptTheOriginalAndQuotedOnes() throws Exception {
        var t = chat();
        var file = send(t.amy(), t.id(), "a.xlsx", book("0"));
        var url = "/api/files/" + file[0];
        for (int i = 1; i <= 34; i++) {
            assertThat(saved(file[0] + "_" + i, t.amyId(), book("v" + i)).json().path("error").asInt()).isZero();
            if (i == 1) {
                t.ben().post("/api/conversations/" + t.id() + "/messages", Map.of("clientMsgId", UUID.randomUUID().toString(),
                    "body", "看", "fileQuote", Map.of("attachmentId", file[0], "version", 2, "sheet", "明细", "cell", "A1")));
            }
        }
        var numbers = new java.util.ArrayList<Integer>();
        t.amy().get(url + "/versions").json().path("versions").forEach(v -> numbers.add(v.path("number").asInt()));
        // 现在是第 35 版，留最近 30 个旧的（5–34），加上第一版和被引用的第二版
        assertThat(numbers).startsWith(35, 34).endsWith(5, 2, 1).hasSize(33);
    }
}
