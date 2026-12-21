package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 个人资料页的封面照片：上传后在 /api/me 里有地址，同公司的人能看、别家公司 404，换了旧文件删掉，自己能删，假图片 400。
 */
class CoverTests extends IntegrationTest {

    private static final Path ROOT = Path.of("build/test-avatars");

    @Autowired
    JdbcClient jdbc;

    record Person(UUID id, ApiClient client) {
    }

    @Test
    void uploadShowReplaceAndDelete() throws Exception {
        var me = person("Cover Owner");
        var colleague = person("Cover Colleague");

        var first = put(me, png(1500, 500));
        assertThat(first.status()).as(first.body()).isEqualTo(200);
        var url = first.json().path("coverUrl").asString();
        assertThat(url).matches("/api/users/" + me.id() + "/cover/[0-9a-f]{10}");
        assertThat(me.client().get("/api/me").json().path("coverUrl").asString()).isEqualTo(url);
        // 同事打开我的资料卡（按 id 查人）也拿得到封面
        var people = colleague.client().get("/api/users?ids=" + me.id()).json();
        assertThat(people.get(0).path("coverUrl").asString()).isEqualTo(url);

        var photo = colleague.client().download(url);
        assertThat(photo.statusCode()).isEqualTo(200);
        assertThat(photo.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        assertThat(photo.headers().firstValue("Content-Security-Policy")).hasValue("sandbox; default-src 'none'");
        var image = ImageIO.read(new ByteArrayInputStream(photo.body()));
        assertThat(image.getWidth()).isEqualTo(1500);
        assertThat(image.getHeight()).isEqualTo(500);

        // 很大的图缩到最长边 1600
        var firstKey = coverKey(me.id());
        var second = put(me, png(3000, 1000));
        assertThat(second.status()).as(second.body()).isEqualTo(200);
        var url2 = second.json().path("coverUrl").asString();
        assertThat(url2).isNotEqualTo(url);
        var big = ImageIO.read(new ByteArrayInputStream(colleague.client().download(url2).body()));
        assertThat(big.getWidth()).isEqualTo(1600);
        // 旧地址 404，旧文件删了
        assertThat(colleague.client().download(url).statusCode()).isEqualTo(404);
        assertThat(Files.exists(ROOT.resolve(firstKey))).isFalse();

        var secondKey = coverKey(me.id());
        assertThat(me.client().delete("/api/me/cover").status()).isEqualTo(204);
        assertThat(me.client().get("/api/me").json().path("coverUrl").isNull()).isTrue();
        assertThat(colleague.client().download(url2).statusCode()).isEqualTo(404);
        assertThat(Files.exists(ROOT.resolve(secondKey))).isFalse();
        // 头像地址不受影响：封面地址不能拿来当头像看
        assertThat(colleague.client().download(url2.replace("/cover/", "/avatar/")).statusCode()).isEqualTo(404);
    }

    @Test
    void otherCompanyAndFakesAreRejected() throws Exception {
        var me = person("Private Cover");
        var outsider = person("Cover Outsider");
        jdbc.sql("UPDATE users SET company_id = :c WHERE id = :id")
            .param("c", accounts.company(newCompanyCode())).param("id", outsider.id()).update();
        var url = put(me, png(900, 300)).json().path("coverUrl").asString();

        assertThat(outsider.client().download(url).statusCode()).isEqualTo(404);
        assertThat(client().download(url).statusCode()).isEqualTo(401);

        var fake = me.client().upload("PUT", "/api/me/cover", "cover.jpg", "image/jpeg", "<html>hi</html>".getBytes(StandardCharsets.UTF_8));
        assertThat(fake.status()).isEqualTo(400);
        assertThat(fake.json().path("code").asString()).isEqualTo("invalid_image");
        // 没换掉原来的
        assertThat(me.client().get("/api/me").json().path("coverUrl").asString()).isEqualTo(url);
    }

    private static ApiClient.Response put(Person person, byte[] png) {
        return person.client().upload("PUT", "/api/me/cover", "cover.png", "image/png", png);
    }

    private Person person(String displayName) {
        var email = uniqueEmail("cover");
        var id = accounts.employee(email, displayName);
        return new Person(id, signedIn(email));
    }

    private String coverKey(UUID userId) {
        return jdbc.sql("SELECT cover_key FROM users WHERE id = :id").param("id", userId).query(String.class).single();
    }

    private static String newCompanyCode() {
        return "cov-" + UUID.randomUUID().toString().substring(0, 8);
    }

    private static byte[] png(int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.MAGENTA);
        g.fillRect(0, 0, width, height);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }
}
