package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 自己的图片当聊天背景：上传就用上，换成别的图片还留着，删了回到默认；只有自己打得开，假图片 400。 */
class WallpaperTests extends IntegrationTest {

    private static final Path ROOT = Path.of("build/test-avatars");

    @Autowired
    JdbcClient jdbc;

    @Test
    void uploadSwitchReplaceAndDelete() throws Exception {
        var email = uniqueEmail("wall");
        var id = accounts.employee(email, "Wall Owner");
        var me = signedIn(email);
        // 还没有图片就不能选
        assertThat(me.patch("/api/me", Map.of("wallpaper", "photo")).status()).isEqualTo(400);

        var first = put(me, png(3000, 1500));
        assertThat(first.status()).as(first.body()).isEqualTo(200);
        assertThat(first.json().path("wallpaper").asString()).isEqualTo("photo");
        var url = first.json().path("wallpaperUrl").asString();
        assertThat(url).matches("/api/me/wallpaper/[0-9a-f]{10}");
        var photo = me.download(url);
        assertThat(photo.statusCode()).isEqualTo(200);
        assertThat(photo.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        assertThat(ImageIO.read(new ByteArrayInputStream(photo.body())).getWidth()).isEqualTo(2560);

        // 换成星空：图片还在，能换回来
        var stars = me.patch("/api/me", Map.of("wallpaper", "stars")).json();
        assertThat(stars.path("wallpaperUrl").asString()).isEqualTo(url);
        assertThat(me.patch("/api/me", Map.of("wallpaper", "photo")).json().path("wallpaper").asString()).isEqualTo("photo");

        // 换一张：旧地址 404，旧文件删了
        var oldKey = key(id);
        var second = put(me, png(400, 800)).json().path("wallpaperUrl").asString();
        assertThat(second).isNotEqualTo(url);
        assertThat(me.download(url).statusCode()).isEqualTo(404);
        assertThat(Files.exists(ROOT.resolve(oldKey))).isFalse();

        var lastKey = key(id);
        var gone = me.delete("/api/me/wallpaper").json();
        assertThat(gone.path("wallpaper").isNull()).isTrue();
        assertThat(gone.path("wallpaperUrl").isNull()).isTrue();
        assertThat(Files.exists(ROOT.resolve(lastKey))).isFalse();
    }

    @Test
    void deletingAnUnusedPhotoKeepsTheChosenPattern() throws Exception {
        var email = uniqueEmail("wall");
        accounts.employee(email, "Wall Stars");
        var me = signedIn(email);
        put(me, png(300, 300));
        me.patch("/api/me", Map.of("wallpaper", "stars"));
        assertThat(me.delete("/api/me/wallpaper").json().path("wallpaper").asString()).isEqualTo("stars");
    }

    @Test
    void onlyTheOwnerCanOpenItAndFakesAreRejected() throws Exception {
        var email = uniqueEmail("wall");
        accounts.employee(email, "Wall Private");
        var me = signedIn(email);
        var url = put(me, png(300, 300)).json().path("wallpaperUrl").asString();
        var other = uniqueEmail("wall");
        accounts.employee(other, "Wall Colleague");
        assertThat(signedIn(other).download(url).statusCode()).isEqualTo(404);
        assertThat(client().download(url).statusCode()).isEqualTo(401);

        var fake = me.upload("PUT", "/api/me/wallpaper", "a.jpg", "image/jpeg", "<html>".getBytes(StandardCharsets.UTF_8));
        assertThat(fake.status()).isEqualTo(400);
        assertThat(fake.json().path("code").asString()).isEqualTo("invalid_image");
        assertThat(me.get("/api/me").json().path("wallpaperUrl").asString()).isEqualTo(url);
    }

    private static ApiClient.Response put(ApiClient me, byte[] png) {
        return me.upload("PUT", "/api/me/wallpaper", "a.png", "image/png", png);
    }

    private String key(UUID id) {
        return jdbc.sql("SELECT wallpaper_key FROM users WHERE id = :id").param("id", id).query(String.class).single();
    }

    private static byte[] png(int width, int height) throws Exception {
        var out = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "png", out);
        return out.toByteArray();
    }
}
