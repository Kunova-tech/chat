package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

/** 小群图标：成员上传、删除、看；非成员 404；私聊和频道不能有；换图标推给所有成员；旧文件会删。 */
class GroupIconTests extends IntegrationTest {

    private static final Path ROOT = Path.of("build/test-avatars/groups");

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static String openChat(ApiClient client, ApiClient... others) {
        var ids = java.util.Arrays.stream(others).map(GroupIconTests::me).toList();
        return client.post("/api/chats", Map.of("userIds", ids)).json().path("id").asString();
    }

    private static ApiClient.Response put(ApiClient client, String id, String type, byte[] content) {
        return client.upload("PUT", "/api/chats/" + id + "/icon", "icon", type, content);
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

    private static long fileCount() throws Exception {
        try (var files = Files.list(ROOT)) {
            return files.count();
        }
    }

    @Test
    void anyMemberUploadsAndEveryMemberSeesIt() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openChat(ann, ben, cat);
        assertThat(ann.get("/api/conversations/" + id).json().path("iconUrl").isNull()).isTrue();

        try (var annSocket = StompTestClient.connect(port, ann)) {
            var res = put(ben, id, "image/png", png(600, 400));

            assertThat(res.status()).as(res.body()).isEqualTo(200);
            var url = res.json().path("iconUrl").asString();
            assertThat(url).matches("/api/chats/" + id + "/icon/[0-9a-f]{10}");
            var event = annSocket.withinOneSecond("conversation.icon");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(id);
            assertThat(event.path("data").path("iconUrl").asString()).isEqualTo(url);

            var photo = cat.download(url);
            assertThat(photo.statusCode()).isEqualTo(200);
            assertThat(photo.headers().firstValue("Content-Type")).hasValue("image/jpeg");
            assertThat(photo.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
            assertThat(photo.headers().firstValue("Content-Security-Policy")).hasValue("sandbox; default-src 'none'");
            assertThat(photo.headers().firstValue("Cache-Control")).hasValue("private, max-age=31536000, immutable");
            var image = ImageIO.read(new ByteArrayInputStream(photo.body()));
            assertThat(image.getWidth()).isEqualTo(256);
            assertThat(image.getHeight()).isEqualTo(256);
            assertThat(ann.get("/api/conversations/" + id).json().path("iconUrl").asString()).isEqualTo(url);
            var inList = ann.get("/api/chats").json();
            assertThat(inList.get(0).path("iconUrl").asString()).isEqualTo(url);
        }
    }

    @Test
    void replacingDeletesTheOldFileAndOldVersionIs404() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openChat(ann, ben, cat);
        var first = put(ann, id, "image/png", png(300, 300)).json().path("iconUrl").asString();
        long before = fileCount();

        var second = put(ben, id, "image/png", png(300, 300)).json().path("iconUrl").asString();

        assertThat(second).isNotEqualTo(first);
        assertThat(fileCount()).isEqualTo(before);
        assertThat(ann.download(first).statusCode()).isEqualTo(404);
        assertThat(ann.download(second).statusCode()).isEqualTo(200);
    }

    @Test
    void anyMemberCanRemoveIt() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openChat(ann, ben, cat);
        var url = put(ann, id, "image/png", png(300, 300)).json().path("iconUrl").asString();
        long before = fileCount();

        try (var catSocket = StompTestClient.connect(port, cat)) {
            assertThat(ben.delete("/api/chats/" + id + "/icon").status()).isEqualTo(204);
            var event = catSocket.withinOneSecond("conversation.icon");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("iconUrl").isNull()).isTrue();
        }

        assertThat(fileCount()).isEqualTo(before - 1);
        assertThat(cat.download(url).statusCode()).isEqualTo(404);
        assertThat(cat.get("/api/conversations/" + id).json().path("iconUrl").isNull()).isTrue();
        // 本来就没有也算成功
        assertThat(ben.delete("/api/chats/" + id + "/icon").status()).isEqualTo(204);
    }

    @Test
    void nonMembersGet404() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var outsider = employee("Out");
        var id = openChat(ann, ben, cat);
        var url = put(ann, id, "image/png", png(300, 300)).json().path("iconUrl").asString();

        assertThat(put(outsider, id, "image/png", png(300, 300)).status()).isEqualTo(404);
        assertThat(outsider.delete("/api/chats/" + id + "/icon").status()).isEqualTo(404);
        assertThat(outsider.download(url).statusCode()).isEqualTo(404);
        assertThat(ann.download(url).statusCode()).isEqualTo(200);
    }

    @Test
    void onlyGroupsHaveIcons() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var dm = openChat(ann, ben);

        var res = put(ann, dm, "image/png", png(300, 300));

        assertThat(res.status()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("not_a_group");
        assertThat(ann.delete("/api/chats/" + dm + "/icon").status()).isEqualTo(400);
    }

    @Test
    void fakeImageIsRejected() throws Exception {
        var ann = employee("Ann");
        var id = openChat(ann, employee("Ben"), employee("Cat"));
        long before = fileCount();

        var res = put(ann, id, "image/png", "<html>not a picture</html>".getBytes(StandardCharsets.UTF_8));

        assertThat(res.status()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("invalid_image");
        assertThat(fileCount()).isEqualTo(before);
    }

    @Test
    void tooLargeIs413() throws Exception {
        var ann = employee("Ann");
        var id = openChat(ann, employee("Ben"), employee("Cat"));

        var res = put(ann, id, "image/png", new byte[10 * 1024 * 1024 + 1]);

        assertThat(res.status()).isEqualTo(413);
        assertThat(res.code()).isEqualTo("file_too_large");
    }
}
