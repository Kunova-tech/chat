package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * 头像照片：上传、同公司的人才能看、旧版本 404、换照片删旧文件、自己删、超级管理员删、推送给同事和自己的其他设备。
 * 数据库是所有测试共用的，每个用例用自己的新公司（pic-xxxxxxxx）。
 */
class AvatarTests extends IntegrationTest {

    private static final Path ROOT = Path.of("build/test-avatars");

    @Autowired
    JdbcClient jdbc;

    /** 测试里建的账号：id 和已登录的客户端。 */
    record Person(UUID id, ApiClient client, String login) {
    }

    @Test
    void uploadAndFetch() throws Exception {
        var code = newCompanyCode();
        var me = person(code, "Photo Owner");
        var colleague = person(code, "Colleague");
        var teamId = sameTeam(me, colleague);

        var res = putAvatar(me, "me.png", "image/png", png(512, 512));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var url = res.json().path("avatarUrl").asString();
        assertThat(url).matches("/api/users/" + me.id() + "/avatar/[0-9a-f]{10}");
        var photo = colleague.client().download(url);
        assertThat(photo.statusCode()).isEqualTo(200);
        assertThat(photo.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        assertThat(photo.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
        assertThat(photo.headers().firstValue("Content-Security-Policy")).hasValue("sandbox; default-src 'none'");
        assertThat(photo.headers().firstValue("Cache-Control")).hasValue("private, max-age=31536000, immutable");
        var image = ImageIO.read(new ByteArrayInputStream(photo.body()));
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(256);
        assertThat(me.client().get("/api/me").json().path("avatarUrl").asString()).isEqualTo(url);
        var members = colleague.client().get("/api/teams/" + teamId + "/members").json();
        var mine = find(members, "userId", me.id());
        assertThat(mine.path("avatarUrl").asString()).isEqualTo(url);
        var theirs = find(members, "userId", colleague.id());
        assertThat(theirs.path("avatarUrl").isNull()).isTrue();
    }

    @Test
    void otherCompanyIs404() throws Exception {
        var me = person(newCompanyCode(), "Private Face");
        var outsider = person(newCompanyCode(), "Outsider");
        var url = uploaded(me, png(300, 300));

        assertThat(outsider.client().download(url).statusCode()).isEqualTo(404);
        assertThat(client().download(url).statusCode()).isEqualTo(401);
        assertThat(me.client().download(url).statusCode()).isEqualTo(200);
    }

    @Test
    void fakeJpegIsRejected() throws Exception {
        var me = person(newCompanyCode(), "Sneaky");
        var before = allFiles();
        var gif = new byte[64];
        System.arraycopy("GIF89a".getBytes(StandardCharsets.US_ASCII), 0, gif, 0, 6);
        var html = "<html><script>alert(1)</script></html>".getBytes(StandardCharsets.UTF_8);
        var broken = new byte[64];
        System.arraycopy(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF}, 0, broken, 0, 3);

        for (var content : List.of(gif, html, broken, new byte[0])) {
            var res = putAvatar(me, "a.jpg", "image/jpeg", content);
            assertThat(res.status()).as(res.body()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("invalid_image");
        }

        assertThat(avatarKey(me.id())).isNull();
        assertThat(allFiles()).isEqualTo(before);
    }

    @Test
    void extremelyWidePngIsRejected() throws Exception {
        // 文件很小、总像素也没超 5000 万，可宽 2000 万：不解码，直接 invalid_image
        var me = person(newCompanyCode(), "Wide");
        var res = putAvatar(me, "wide.png", "image/png", pngHeader(20_000_000, 2));
        assertThat(res.status()).as(res.body()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("invalid_image");
        assertThat(avatarKey(me.id())).isNull();
    }

    @Test
    void tooLargeIs413() throws Exception {
        var me = person(newCompanyCode(), "Big File");
        var content = new byte[10 * 1024 * 1024 + 1];
        var head = png(10, 10);
        System.arraycopy(head, 0, content, 0, head.length);

        var res = putAvatar(me, "big.png", "image/png", content);

        assertThat(res.status()).as(res.body()).isEqualTo(413);
        assertThat(res.code()).isEqualTo("file_too_large");
        assertThat(avatarKey(me.id())).isNull();
    }

    @Test
    void uploadsAreRateLimited() throws Exception {
        var me = person(newCompanyCode(), "Busy");
        var junk = "not an image".getBytes(StandardCharsets.UTF_8);
        for (int i = 0; i < 20; i++) {
            assertThat(putAvatar(me, "a.png", "image/png", junk).status()).isEqualTo(400);
        }

        var res = putAvatar(me, "a.png", "image/png", png(64, 64));

        assertThat(res.status()).as(res.body()).isEqualTo(429);
        assertThat(avatarKey(me.id())).isNull();
    }

    @Test
    void oldVersionIs404() throws Exception {
        var me = person(newCompanyCode(), "Changer");
        var first = uploaded(me, png(200, 200));
        var second = uploaded(me, png(400, 300));

        assertThat(second).isNotEqualTo(first);
        assertThat(me.client().download(first).statusCode()).isEqualTo(404);
        assertThat(me.client().download(second).statusCode()).isEqualTo(200);
        assertThat(me.client().download("/api/users/" + me.id() + "/avatar/nothex!!!!").statusCode()).isEqualTo(404);
        assertThat(me.client().download("/api/users/not-a-uuid/avatar/0123456789").statusCode()).isEqualTo(404);
    }

    @Test
    void replacingDeletesOldFile() throws Exception {
        var me = person(newCompanyCode(), "Replacer");
        uploaded(me, png(200, 200));
        uploaded(me, png(200, 200));

        assertThat(filesOf(me.id())).containsExactly(avatarKey(me.id()));
    }

    @Test
    void deleteFallsBack() throws Exception {
        var me = person(newCompanyCode(), "Remover");
        var url = uploaded(me, png(200, 200));

        var res = me.client().delete("/api/me/avatar");

        assertThat(res.status()).as(res.body()).isEqualTo(204);
        assertThat(me.client().get("/api/me").json().path("avatarUrl").isNull()).isTrue();
        assertThat(me.client().download(url).statusCode()).isEqualTo(404);
        assertThat(filesOf(me.id())).isEmpty();
        // 没有照片时再删一次也是 204
        assertThat(me.client().delete("/api/me/avatar").status()).isEqualTo(204);
    }

    @Test
    void superadminRemovesPhoto() throws Exception {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var worker = person(code, "Bad Photo");
        var otherAdmin = superadmin(newCompanyCode());
        uploaded(worker, png(200, 200));

        var foreign = otherAdmin.client().delete("/api/admin/employees/" + worker.id() + "/avatar");
        assertThat(foreign.status()).as(foreign.body()).isEqualTo(404);
        assertThat(foreign.code()).isEqualTo("employee_not_found");
        assertThat(avatarKey(worker.id())).isNotNull();

        var res = admin.client().delete("/api/admin/employees/" + worker.id() + "/avatar");

        assertThat(res.status()).as(res.body()).isEqualTo(204);
        assertThat(avatarKey(worker.id())).isNull();
        assertThat(filesOf(worker.id())).isEmpty();
        assertThat(actions(worker.id())).containsExactly("delete_avatar:" + admin.id());
        assertThat(worker.client().get("/api/me").json().path("avatarUrl").isNull()).isTrue();
        var list = admin.client().get("/api/admin/employees").json();
        var row = find(list, "id", worker.id());
        assertThat(row.has("avatarUrl")).isTrue();
        assertThat(row.path("avatarUrl").isNull()).isTrue();
    }

    @Test
    void employeeListShowsPhoto() throws Exception {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var worker = person(code, "Listed");
        var url = uploaded(worker, png(200, 200));

        var list = admin.client().get("/api/admin/employees").json();

        var row = find(list, "id", worker.id());
        assertThat(row.path("avatarUrl").asString()).isEqualTo(url);
    }

    @Test
    void changeReachesTeammates() throws Exception {
        var code = newCompanyCode();
        var me = person(code, "Live Photo");
        var colleague = person(code, "Watcher");
        sameTeam(me, colleague);
        var otherDevice = signedIn(me.login());

        try (var teammate = StompTestClient.connect(port, colleague.client());
             var mine = StompTestClient.connect(port, otherDevice)) {
            var url = uploaded(me, png(200, 200));

            var updated = teammate.withinOneSecond("user.updated");
            assertThat(updated).isNotNull();
            assertThat(updated.path("data").path("userId").asString()).isEqualTo(me.id().toString());
            assertThat(updated.path("data").path("displayName").asString()).isEqualTo("Live Photo");
            assertThat(updated.path("data").path("avatarUrl").asString()).isEqualTo(url);
            var self = mine.withinOneSecond("me.updated");
            assertThat(self).isNotNull();
            assertThat(self.path("data").path("avatarUrl").asString()).isEqualTo(url);

            assertThat(me.client().delete("/api/me/avatar").status()).isEqualTo(204);
            var removed = teammate.withinOneSecond("user.updated");
            assertThat(removed).isNotNull();
            assertThat(removed.path("data").has("avatarUrl")).isTrue();
            assertThat(removed.path("data").path("avatarUrl").isNull()).isTrue();
        }
    }

    // ---- 工具 ----

    /** 上传一张 PNG，确认成功，返回新的头像地址。 */
    private static String uploaded(Person person, byte[] png) {
        var res = putAvatar(person, "photo.png", "image/png", png);
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var url = res.json().path("avatarUrl").asString();
        assertThat(url).matches("/api/users/" + person.id() + "/avatar/[0-9a-f]{10}");
        return url;
    }

    private static ApiClient.Response putAvatar(Person person, String name, String type, byte[] content) {
        return person.client().upload("PUT", "/api/me/avatar", name, type, content);
    }

    private Person person(String code, String displayName) {
        var username = "u" + UUID.randomUUID().toString().substring(0, 8);
        var id = accounts.employee(code, username, uniqueEmail(username), displayName);
        var login = username + "@" + code;
        return new Person(id, signedIn(login), login);
    }

    private Person superadmin(String code) {
        var username = "a" + UUID.randomUUID().toString().substring(0, 8);
        var id = accounts.employee(code, username, uniqueEmail(username), "Admin " + username);
        accounts.makeSuperadmin(id);
        var login = username + "@" + code;
        return new Person(id, signedIn(login), login);
    }

    /** owner 建一个团队，other 用邀请链接加入。返回团队 id。 */
    private static String sameTeam(Person owner, Person other) {
        var teamId = owner.client().post("/api/teams", Map.of("name", "Studio")).json().path("id").asString();
        var url = owner.client().post("/api/teams/" + teamId + "/invites",
            Map.of("role", "member", "expiresInHours", 24)).json().path("url").asString();
        assertThat(other.client().post("/api/invites/" + url.substring(url.lastIndexOf('/') + 1) + "/accept", null)
            .status()).isLessThan(300);
        return teamId;
    }

    private String avatarKey(UUID userId) {
        return jdbc.sql("SELECT avatar_key FROM users WHERE id = :id").param("id", userId)
            .query(String.class).optional().orElse(null);
    }

    private List<String> actions(UUID targetId) {
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE target_user_id = :id ORDER BY id")
            .param("id", targetId).query(String.class).list();
    }

    /** 头像目录里这个人的文件名。 */
    private static List<String> filesOf(UUID userId) throws IOException {
        return allFiles().stream().filter(name -> name.startsWith(userId.toString())).toList();
    }

    /** 头像目录里所有的文件名（包括临时文件），排好序。 */
    private static List<String> allFiles() throws IOException {
        if (!Files.isDirectory(ROOT)) {
            return List.of();
        }
        try (Stream<Path> files = Files.list(ROOT)) {
            return files.map(p -> p.getFileName().toString()).sorted().toList();
        }
    }

    private static JsonNode find(JsonNode list, String field, UUID id) {
        for (var e : list) {
            if (e.path(field).asString().equals(id.toString())) {
                return e;
            }
        }
        throw new AssertionError("No " + id + " in " + list);
    }

    private static byte[] png(int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.ORANGE);
        g.fillRect(0, 0, width, height);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    /** 只有文件头的 PNG（16 位 RGBA），尺寸随便写：读尺寸只看 IHDR */
    private static byte[] pngHeader(int width, int height) {
        var ihdr = ByteBuffer.allocate(17).put("IHDR".getBytes(StandardCharsets.US_ASCII))
            .putInt(width).putInt(height).put((byte) 16).put((byte) 6).put((byte) 0).put((byte) 0).put((byte) 0);
        var crc = new CRC32();
        crc.update(ihdr.array());
        var iend = new byte[] {0, 0, 0, 0, 'I', 'E', 'N', 'D', (byte) 0xAE, 0x42, 0x60, (byte) 0x82};
        return ByteBuffer.allocate(8 + 4 + 17 + 4 + iend.length)
            .put(new byte[] {(byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10})
            .putInt(13).put(ihdr.array()).putInt((int) crc.getValue())
            .put(iend).array();
    }

    private static String newCompanyCode() {
        return "pic-" + UUID.randomUUID().toString().substring(0, 8);
    }
}
