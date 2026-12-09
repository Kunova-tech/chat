package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

/** 频道和话题的图标：一个表情（topicIcon），或者上传一张图片（iconUrl，和小群图标一样）；只有能管的人能换。 */
class ChannelIconTests extends IntegrationTest {

    private static byte[] png() throws Exception {
        var image = new BufferedImage(300, 300, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.ORANGE);
        g.fillRect(0, 0, 300, 300);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    private static ApiClient.Response upload(ApiClient client, String id) throws Exception {
        return client.upload("PUT", "/api/conversations/" + id + "/icon", "icon", "image/png", png());
    }

    private static ApiClient.Response createChannel(ApiClient client, String teamId, String name, List<String> memberIds,
                                                    String icon) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("isPrivate", true);
        body.put("memberIds", memberIds);
        if (icon != null) {
            body.put("icon", icon);
        }
        return client.post("/api/teams/" + teamId + "/channels", body);
    }

    @Test
    void channelManagersPickAnEmojiOrAPictureAndMembersSeeIt() throws Exception {
        var leader = employee("Leader");
        var member = employee("Member");
        var outsider = employee("Outsider");
        var teamId = createTeam("Icons", leader, member, outsider);

        // 建频道时就能带一个表情；不是一个表情 400
        assertThat(createChannel(leader, teamId, "坏图标", List.of(), "abc").code()).isEqualTo("validation_failed");
        var created = createChannel(leader, teamId, "设计", List.of(idOf(member)), "🚀");
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        assertThat(created.json().path("topicIcon").asString()).isEqualTo("🚀");
        var channelId = created.json().path("id").asString();

        // 能管的人换表情、清掉；普通成员 403
        var changed = leader.patch("/api/conversations/" + channelId, Map.of("icon", "🎯"));
        assertThat(changed.json().path("topicIcon").asString()).isEqualTo("🎯");
        assertThat(member.patch("/api/conversations/" + channelId, Map.of("icon", "😀")).status()).isEqualTo(403);

        // 上传图片：能管的人可以，成员 403，不在频道的人 404；成员看得到地址、打得开
        assertThat(upload(member, channelId).status()).isEqualTo(403);
        assertThat(upload(outsider, channelId).status()).isEqualTo(404);
        var uploaded = upload(leader, channelId);
        assertThat(uploaded.status()).as(uploaded.body()).isEqualTo(200);
        var url = uploaded.json().path("iconUrl").asString();
        assertThat(url).startsWith("/api/chats/" + channelId + "/icon/");
        var seen = member.get("/api/conversations/" + channelId).json();
        assertThat(seen.path("iconUrl").asString()).isEqualTo(url);
        assertThat(seen.path("topicIcon").asString()).isEqualTo("🎯");
        assertThat(member.download(url).statusCode()).isEqualTo(200);
        assertThat(outsider.download(url).statusCode()).isEqualTo(404);

        // 删掉图片：退回表情
        assertThat(member.delete("/api/conversations/" + channelId + "/icon").status()).isEqualTo(403);
        assertThat(leader.delete("/api/conversations/" + channelId + "/icon").status()).isEqualTo(204);
        assertThat(member.get("/api/conversations/" + channelId).json().path("iconUrl").isNull()).isTrue();
    }

    @Test
    void theOpenerAndChannelManagersChangeATopicPicture() throws Exception {
        var leader = employee("Leader");
        var opener = employee("Opener");
        var member = employee("Member");
        var teamId = createTeam("Topic icons", leader, opener, member);
        var channelId = createChannel(leader, teamId, "AIOS", List.of(idOf(opener), idOf(member)), null)
            .json().path("id").asString();
        var topicId = opener.post("/api/conversations/" + channelId + "/topics", Map.of("name", "需求"))
            .json().path("id").asString();

        assertThat(upload(member, topicId).status()).isEqualTo(403);
        assertThat(upload(opener, topicId).status()).isEqualTo(200);
        var byLeader = upload(leader, topicId);
        assertThat(byLeader.status()).isEqualTo(200);
        assertThat(member.get("/api/conversations/" + topicId).json().path("iconUrl").asString())
            .isEqualTo(byLeader.json().path("iconUrl").asString());

        // 删频道：话题一起删，图标也打不开了
        assertThat(leader.delete("/api/conversations/" + channelId).status()).isEqualTo(204);
        assertThat(member.download(byLeader.json().path("iconUrl").asString()).statusCode()).isEqualTo(404);
    }
}
