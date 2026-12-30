package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.Duration;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

/**
 * 公司之间完全隔开（ADR-0025）：kunzz（A）和一家新公司（B）的人互相找不到、不能聊天、不能邀请、
 * 看不到在线状态和资料、看不到对方的贴纸包；B 的管理员看不到、管不了 kunzz 的团队；
 * presence.changed 和 user.updated 不推给别的公司的人。
 * 数据库是所有测试共用的：每个用例自己建一家新公司 B，名字、邮箱都带随机的一段。
 */
class CompanyIsolationTests extends IntegrationTest {

    /** 测试里建的人：id、已登录的客户端、名字（带随机的一段，搜得到、不会撞名）。 */
    record Person(String id, ApiClient client, String name) {
    }

    @Test
    void searchAndIdLookupStayInTheCompany() {
        var b = "b" + UUID.randomUUID().toString().substring(0, 8);
        var ann = kunzz("Ann");
        var bob = inB(b, "Bob");
        var bea = inB(b, "Bea");

        assertThat(ids(ann.client().get("/api/users?query=" + bob.name()).json())).isEmpty();
        assertThat(ids(bob.client().get("/api/users?query=" + ann.name()).json())).isEmpty();
        assertThat(ids(bob.client().get("/api/users?query=" + bea.name()).json())).containsExactly(bea.id());
        assertThat(ids(ann.client().get("/api/users?ids=" + bob.id() + "," + bea.id()).json())).isEmpty();
        assertThat(ids(bob.client().get("/api/users?ids=" + ann.id() + "," + bea.id()).json()))
            .containsExactly(bea.id());
    }

    @Test
    void noChatsOrInvitesAcrossCompanies() {
        var b = "b" + UUID.randomUUID().toString().substring(0, 8);
        var ann = kunzz("Ann");
        var amy = kunzz("Amy");
        var bob = inB(b, "Bob");

        var dm = ann.client().post("/api/chats", Map.of("userIds", List.of(bob.id())));
        assertThat(dm.status()).isEqualTo(400);
        assertThat(dm.json().path("fields").has("userIds")).isTrue();
        var group = ann.client().post("/api/chats", Map.of("userIds", List.of(amy.id(), bob.id())));
        assertThat(group.status()).isEqualTo(400);

        var ok = ann.client().post("/api/chats", Map.of("userIds", List.of(amy.id())));
        assertThat(ok.status()).as(ok.body()).isIn(200, 201);
        var groupId = ann.client().post("/api/chats/groups", Map.of("name", "Mixed", "userIds", List.of(amy.id())))
            .json().path("id").asString();
        var add = ann.client().post("/api/conversations/" + groupId + "/members", Map.of("userIds", List.of(bob.id())));
        assertThat(add.status()).isEqualTo(400);

        var invite = ann.client().post("/api/calendar/events", event(List.of(bob.id())));
        assertThat(invite.status()).isEqualTo(400);
        assertThat(invite.json().path("fields").has("attendeeIds")).isTrue();
        assertThat(bob.client().post("/api/calendar/events", event(List.of(ann.id()))).status()).isEqualTo(400);
    }

    @Test
    void presenceProfileAndStickersAreHidden() throws Exception {
        var b = "b" + UUID.randomUUID().toString().substring(0, 8);
        var ann = kunzz("Ann");
        var bob = inB(b, "Bob");
        var bea = inB(b, "Bea");
        var photo = bob.client().upload("PUT", "/api/me/avatar", "me.png", "image/png", png());
        assertThat(photo.status()).as(photo.body()).isEqualTo(200);
        var avatarUrl = photo.json().path("avatarUrl").asString();
        var sticker = bob.client().upload("/api/stickers/favorites", "s.png", "image/png", png());
        assertThat(sticker.status()).as(sticker.body()).isEqualTo(201);
        var stickerId = sticker.json().path("id").asString();
        var packId = sticker.json().path("packId").asString();

        try (var bobSocket = StompTestClient.connect(port, bob.client())) {
            assertThat(bobSocket.isConnected()).isTrue();
            assertThat(bea.client().get("/api/presence").json().toString()).contains(bob.id());
            assertThat(ann.client().get("/api/presence").json().toString()).doesNotContain(bob.id());
            assertThat(ann.client().get("/api/presence/status").json().toString()).doesNotContain(bob.id());
        }

        assertThat(ann.client().get("/api/presence/" + bob.id() + "/last-seen").status()).isEqualTo(404);
        assertThat(bea.client().get("/api/presence/" + bob.id() + "/last-seen").status()).isEqualTo(200);
        // 断开连接后时间是稍后才记的，等同公司的人看到了，再看别的公司的人看不到
        org.awaitility.Awaitility.await().untilAsserted(() ->
            assertThat(bea.client().get("/api/presence/last-seen").json().has(bob.id())).isTrue());
        assertThat(ann.client().get("/api/presence/last-seen").json().has(bob.id())).isFalse();
        assertThat(ann.client().get("/api/calendar/availability/" + bob.id()).status()).isEqualTo(404);
        assertThat(bea.client().get("/api/calendar/availability/" + bob.id()).status()).isEqualTo(200);
        assertThat(ann.client().download(avatarUrl).statusCode()).isEqualTo(404);
        assertThat(bea.client().download(avatarUrl).statusCode()).isEqualTo(200);

        // 别的公司的人收藏不了、发不了 Bob 的贴纸；Bob 的收藏同公司的人也动不了（404，收藏只有自己看得到）
        assertThat(ann.client().post("/api/stickers/" + stickerId + "/saved", Map.of()).code()).isEqualTo("sticker_not_found");
        assertThat(bea.client().post("/api/stickers/" + stickerId + "/saved", Map.of()).status()).isEqualTo(200);
        var order = Map.of("ids", List.of(stickerId));
        assertThat(ann.client().put("/api/stickers/packs/" + packId + "/stickers/order", order).status()).isEqualTo(404);
        assertThat(bea.client().put("/api/stickers/packs/" + packId + "/stickers/order", order).status()).isEqualTo(404);
    }

    @Test
    void otherCompanyAdminCannotSeeOrManageTeams() {
        var b = "b" + UUID.randomUUID().toString().substring(0, 8);
        var ann = kunzz("Ann");
        var bob = inB(b, "Bob");
        var bAdmin = inB(b, "B Admin");
        accounts.makeSuperadmin(UUID.fromString(bAdmin.id()));
        var teamId = createTeam("Kunzz Only", ann.client());
        var kunzzAdmin = companyAdmin();

        var listed = bAdmin.client().get("/api/admin/teams");
        assertThat(listed.status()).isEqualTo(200);
        assertThat(listed.body()).doesNotContain(teamId);
        assertThat(kunzzAdmin.get("/api/admin/teams").body()).contains(teamId);

        var path = "/api/teams/" + teamId;
        for (var res : List.of(
            bAdmin.client().get(path + "/members"),
            bAdmin.client().patch(path, Map.of("name", "Taken over " + UUID.randomUUID())),
            bAdmin.client().post(path + "/members", Map.of("userIds", List.of(bob.id()), "role", "member")),
            bAdmin.client().delete(path))) {
            assertThat(res.status()).as(res.body()).isEqualTo(404);
            assertThat(res.code()).isEqualTo("team_not_found");
        }
        assertThat(kunzzAdmin.get(path + "/members").status()).isEqualTo(200);

        // kunzz 的管理员也不能把 B 的人拉进团队
        var cross = kunzzAdmin.post(path + "/members", Map.of("userIds", List.of(bob.id()), "role", "member"));
        assertThat(cross.status()).isEqualTo(400);

        // 团队名只在公司里不能重名
        var name = "Same Name " + UUID.randomUUID().toString().substring(0, 8);
        var kunzzTeam = kunzzAdmin.post("/api/teams", Map.of("name", name, "memberIds", List.of(),
            "leaderIds", List.of()));
        assertThat(kunzzTeam.status()).as(kunzzTeam.body()).isEqualTo(201);
        var bTeam = bAdmin.client().post("/api/teams", Map.of("name", name, "memberIds", List.of(bob.id()),
            "leaderIds", List.of()));
        assertThat(bTeam.status()).as(bTeam.body()).isEqualTo(201);
        var again = bAdmin.client().post("/api/teams", Map.of("name", name.toLowerCase(), "memberIds", List.of(),
            "leaderIds", List.of()));
        assertThat(again.code()).isEqualTo("team_name_taken");
    }

    @Test
    void presenceAndProfilePushesStayInTheCompany() throws Exception {
        var b = "b" + UUID.randomUUID().toString().substring(0, 8);
        var ann = kunzz("Ann");
        var bob = inB(b, "Bob");
        var bea = inB(b, "Bea");
        var bAdmin = inB(b, "B Admin");
        accounts.makeSuperadmin(UUID.fromString(bAdmin.id()));

        try (var annSocket = StompTestClient.connect(port, ann.client());
             var beaSocket = StompTestClient.connect(port, bea.client())) {
            annSocket.drain();
            beaSocket.drain();
            try (var bobSocket = StompTestClient.connect(port, bob.client())) {
                assertThat(bobSocket.isConnected()).isTrue();
                assertThat(beaSocket.await(e -> isAbout(e, "presence.changed", bob.id()))).isNotNull();
                assertThat(annSocket.await(e -> isAbout(e, "presence.changed", bob.id()), 500)).isNull();

                var rename = bAdmin.client().patch("/api/admin/employees/" + bob.id(),
                    Map.of("displayName", "Bobby " + UUID.randomUUID().toString().substring(0, 4)));
                assertThat(rename.status()).as(rename.body()).isEqualTo(200);
                assertThat(beaSocket.await(e -> isAbout(e, "user.updated", bob.id()))).isNotNull();
                assertThat(annSocket.await(e -> isAbout(e, "user.updated", bob.id()), 500)).isNull();
            }
        }
    }

    // ---- 工具 ----

    private Person kunzz(String name) {
        var unique = name.replace(" ", "") + "-" + UUID.randomUUID().toString().substring(0, 8);
        var email = uniqueEmail("a");
        var id = accounts.employee(email, unique);
        return new Person(id.toString(), signedIn(email), unique);
    }

    private Person inB(String companyCode, String name) {
        var unique = name.replace(" ", "") + "-" + UUID.randomUUID().toString().substring(0, 8);
        var email = uniqueEmail("b");
        var id = accounts.elsewhere(companyCode, email, unique);
        return new Person(id.toString(), signedIn(email), unique);
    }

    private static List<String> ids(tools.jackson.databind.JsonNode list) {
        var result = new java.util.ArrayList<String>();
        list.forEach(node -> result.add(node.path("id").asString()));
        return result;
    }

    private static boolean isAbout(tools.jackson.databind.JsonNode event, String type, String userId) {
        return type.equals(event.path("type").asString())
            && userId.equals(event.path("data").path("userId").asString());
    }

    private Map<String, Object> event(List<String> attendees) {
        var start = clock.instant().plus(Duration.ofDays(1));
        var body = new HashMap<String, Object>();
        body.put("title", "Cross-company");
        body.put("start", DateTimeFormatter.ISO_INSTANT.format(start));
        body.put("end", DateTimeFormatter.ISO_INSTANT.format(start.plus(Duration.ofHours(1))));
        body.put("allDay", false);
        body.put("timeZone", "UTC");
        body.put("recurrence", "none");
        body.put("reminderMinutes", null);
        body.put("online", false);
        body.put("attendeeIds", attendees);
        return body;
    }

    private static byte[] png() throws Exception {
        var image = new BufferedImage(64, 64, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.ORANGE);
        g.fillRect(0, 0, 64, 64);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }
}
