package app.chat.team;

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
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

/** 团队图标（logo）：只有公司管理员能换、能删；团队成员和管理员能看，别人 404；删团队时文件一起删。 */
class TeamIconTests extends IntegrationTest {

    private static final Path ROOT = Path.of("build/test-avatars/teams");

    private static ApiClient.Response put(ApiClient client, String teamId, String type, byte[] content) {
        return client.upload("PUT", "/api/teams/" + teamId + "/icon", "logo", type, content);
    }

    private static byte[] png(int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.BLUE);
        g.fillRect(0, 0, width, height);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    private static String iconOf(ApiClient client, String teamId) {
        for (var team : client.get("/api/teams").json()) {
            if (team.path("id").asString().equals(teamId)) {
                return team.path("iconUrl").isNull() ? null : team.path("iconUrl").asString();
            }
        }
        throw new AssertionError("team not listed");
    }

    @Test
    void adminUploadsAndMembersSeeIt() throws Exception {
        var leader = employee("Leader");
        var member = employee("Member");
        var outsider = employee("Outsider");
        var teamId = createTeam("Logo", leader, member);
        var admin = companyAdmin();
        assertThat(iconOf(member, teamId)).isNull();

        // 只有公司管理员能换：团队里的负责人 403，团队外的人 404
        assertThat(put(leader, teamId, "image/png", png(40, 40)).status()).isEqualTo(403);
        assertThat(put(outsider, teamId, "image/png", png(40, 40)).status()).isEqualTo(404);

        var res = put(admin, teamId, "image/png", png(600, 400));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var url = res.json().path("iconUrl").asString();
        assertThat(url).matches("/api/teams/" + teamId + "/icon/[0-9a-f]+");
        assertThat(iconOf(member, teamId)).isEqualTo(url);
        var listed = admin.get("/api/admin/teams").json().findValuesAsString("iconUrl");
        assertThat(listed).contains(url);

        // 成员能看，256×256 的 JPEG；团队外的人 404
        var photo = member.download(url);
        assertThat(photo.statusCode()).isEqualTo(200);
        assertThat(photo.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        assertThat(photo.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
        var image = ImageIO.read(new ByteArrayInputStream(photo.body()));
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(256);
        assertThat(outsider.download(url).statusCode()).isEqualTo(404);
        // 管理员不在团队里也能看
        assertThat(admin.download(url).statusCode()).isEqualTo(200);

        // 不是图片：400，原来的图标还在
        var bad = put(admin, teamId, "image/png", "not an image".getBytes(StandardCharsets.UTF_8));
        assertThat(bad.code()).isEqualTo("invalid_image");
        assertThat(iconOf(member, teamId)).isEqualTo(url);

        // 删掉：回到首字；负责人删不了
        assertThat(leader.delete("/api/teams/" + teamId + "/icon").status()).isEqualTo(403);
        assertThat(admin.delete("/api/teams/" + teamId + "/icon").status()).isEqualTo(204);
        assertThat(iconOf(member, teamId)).isNull();
        assertThat(member.download(url).statusCode()).isEqualTo(404);
        assertThat(admin.delete("/api/teams/" + teamId + "/icon").status()).isEqualTo(204);
    }

    @Test
    void deletingTheTeamDeletesTheIcon() throws Exception {
        var leader = employee("Leader");
        var teamId = createTeam("Gone", leader);
        var admin = companyAdmin();
        assertThat(put(admin, teamId, "image/png", png(80, 80)).status()).isEqualTo(200);
        assertThat(Files.exists(ROOT.resolve(teamId + ".jpg"))).isTrue();

        assertThat(admin.delete("/api/teams/" + teamId).status()).isEqualTo(204);
        assertThat(Files.exists(ROOT.resolve(teamId + ".jpg"))).isFalse();
    }
}
