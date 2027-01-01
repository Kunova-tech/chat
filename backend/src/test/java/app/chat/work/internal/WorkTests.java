package app.chat.work.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.FakeAios;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import app.chat.work.WorkMornings;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 「工作」（ADR-0044）：谁有这一格、替谁转给 AIOS、红点和通知、AIOS 说不行或连不上。
 * 每个测试用自己的一家公司；同步关着，直接调 WorkService。
 */
class WorkTests extends IntegrationTest {

    private static final String ITEM = "11111111-1111-4111-8111-111111111111";
    private static final String OTHER = "22222222-2222-4222-8222-222222222222";

    @Autowired
    private WorkService work;

    @Autowired
    private WorkMornings mornings;

    @Autowired
    private JdbcClient jdbc;

    private String code;
    private String headEmail;
    private String workerEmail;
    private ApiClient head;
    private ApiClient worker;

    @BeforeEach
    void company() {
        FakeAios.reset();
        jdbc.sql("DELETE FROM work_feed").update();
        // 一个集团只能连一家公司：上一个测试的先断开
        jdbc.sql("DELETE FROM aios_links WHERE entity_id = 'entity 1'").update();
        code = "work" + UUID.randomUUID().toString().substring(0, 8);
        headEmail = uniqueEmail("head");
        workerEmail = uniqueEmail("worker");
        var headId = accounts.elsewhere(code, headEmail, "Head");
        accounts.elsewhere(code, workerEmail, "Worker");
        jdbc.sql("INSERT INTO aios_links (company_id, entity_id, entity_name, work) VALUES (:c, :e, 'Holdings', true)")
            .param("e", "entity 1")
            .param("c", accounts.companyOf(headId)).update();
        head = signedIn(headEmail);
        worker = signedIn(workerEmail);
        FakeAios.work("GET /people", 200, Map.of("emails", List.of(headEmail.toUpperCase(), workerEmail)));
        work.syncPeople();
    }

    @Test
    void onlyPeopleWithAnAccountInALinkedCompanyHaveIt() {
        assertThat(worker.get("/api/work/summary").json().path("enabled").asBoolean()).isTrue();

        // 邮箱在 AIOS 里也有，可是公司没跟着 AIOS
        var strangerEmail = uniqueEmail("stranger");
        accounts.elsewhere("x" + code, strangerEmail, "Stranger");
        var stranger = signedIn(strangerEmail);
        FakeAios.work("GET /people", 200, Map.of("emails", List.of(workerEmail, strangerEmail)));
        work.syncPeople();
        assertThat(stranger.get("/api/work/summary").json().path("enabled").asBoolean()).isFalse();
        var refused = stranger.get("/api/work");
        assertThat(refused.status()).isEqualTo(404);
        assertThat(refused.code()).isEqualTo("work_no_account");
        assertThat(FakeAios.asked()).noneMatch(a -> strangerEmail.equals(a.person()));

        // 名单里没有了：这一格也没有了
        assertThat(head.get("/api/work/summary").json().path("enabled").asBoolean()).isFalse();
        assertThat(client().get("/api/work/summary").status()).isEqualTo(401);
    }

    /** 连着别的商户的公司没有「工作」；同一个商户的另一家公司，人也不互相显示。 */
    @Test
    void peopleOfAnotherCompanyAreNeverShown() {
        var nextDoorEmail = uniqueEmail("next-door");
        var otherEmail = uniqueEmail("other-merchant");
        link(accounts.companyOf(accounts.elsewhere("n" + code, nextDoorEmail, "Next door")), true);
        link(accounts.companyOf(accounts.elsewhere("o" + code, otherEmail, "Other merchant")), false);
        FakeAios.work("GET /people", 200, Map.of("emails", List.of(workerEmail, nextDoorEmail, otherEmail)));
        work.syncPeople();

        assertThat(signedIn(nextDoorEmail).get("/api/work/summary").json().path("enabled").asBoolean()).isTrue();
        var other = signedIn(otherEmail);
        assertThat(other.get("/api/work/summary").json().path("enabled").asBoolean()).isFalse();
        assertThat(other.get("/api/work").status()).isEqualTo(404);
        assertThat(FakeAios.asked()).noneMatch(a -> otherEmail.equals(a.person()));

        FakeAios.work("GET /board", 200, Map.of("mine", Map.of("me", "a-worker", "items", List.of()),
            "queue", List.of(), "toShare", List.of(), "late", List.of(),
            "emails", Map.of("a-worker", workerEmail, "a-next", nextDoorEmail, "a-other", otherEmail)));
        var people = worker.get("/api/work").json().path("chat");
        assertThat(people.has("a-worker")).isTrue();
        assertThat(people.has("a-next")).isFalse();
        assertThat(people.has("a-other")).isFalse();
    }

    private void link(java.util.UUID companyId, boolean work) {
        jdbc.sql("INSERT INTO aios_links (company_id, entity_id, entity_name, work) VALUES (:c, :e, 'Other', :w)")
            .param("c", companyId).param("e", "entity of " + companyId).param("w", work).update();
    }

    @Test
    void thePageIsReadAsThePersonAndNeverShowsEmails() {
        FakeAios.work("GET /board", 200, Map.of("mine", Map.of("me", "a-worker", "items", List.of(Map.of("id", ITEM))),
            "queue", List.of(), "toShare", List.of(), "late", List.of(),
            "emails", Map.of("a-worker", workerEmail, "a-head", headEmail, "a-other", "nobody@example.test")));

        var board = worker.get("/api/work");

        assertThat(board.status()).as(board.body()).isEqualTo(200);
        assertThat(board.body()).doesNotContain("@");
        assertThat(board.json().path("chat").path("a-head").asString()).isEqualTo(idOf(head));
        assertThat(board.json().path("chat").has("a-other")).isFalse();
        var asked = FakeAios.asked().getLast();
        assertThat(asked.person()).isEqualTo(workerEmail);
        assertThat(asked.path()).isEqualTo("/board?entityId=entity%201");

        // 从聊天里的卡片点进来：那一项可能不在任何一组里，单独要
        worker.get("/api/work?open=" + ITEM);
        assertThat(FakeAios.asked().getLast().path()).isEqualTo("/board?entityId=entity%201&open=" + ITEM);
    }

    @Test
    void aHeadGivesWorkOutAsThemselves() {
        FakeAios.work("GET /team", 200, Map.of("entityId", "entity 1", "people", List.of(Map.of("id", "a-worker", "name", "Worker")),
            "emails", Map.of("a-worker", workerEmail, "a-other", "nobody@example.test")));
        var team = head.get("/api/work/team");
        assertThat(team.status()).as(team.body()).isEqualTo(200);
        assertThat(team.body()).doesNotContain("@");
        assertThat(team.json().path("chat").path("a-worker").asString()).isEqualTo(idOf(worker));
        assertThat(FakeAios.asked().getLast().path()).isEqualTo("/team?entityId=entity%201");
        head.get("/api/work/team?entityId=other%26x");
        assertThat(FakeAios.asked().getLast().path()).as("公司的编号不能带进别的参数").isEqualTo("/team?entityId=other%26x");

        FakeAios.work("POST /items", 200, Map.of("count", 1));
        assertThat(head.post("/api/work/items", Map.of("title", "盘点", "userIds", List.of("a-worker"))).status()).isEqualTo(200);
        var given = FakeAios.asked().getLast();
        assertThat(given.person()).isEqualTo(headEmail);
        assertThat(given.body()).contains("盘点", "a-worker");
        FakeAios.work("POST /items/assign", 200, Map.of("count", 1));
        assertThat(head.post("/api/work/items/assign", Map.of("ids", List.of(ITEM), "userIds", List.of("a-worker"))).status()).isEqualTo(200);

        // 不是 Head：谁能派由 AIOS 说
        FakeAios.work("POST /items", 403, Map.of("message", "work.headsOnly"));
        var refused = worker.post("/api/work/items", Map.of("title", "盘点", "userIds", List.of("a-worker")));
        assertThat(refused.status()).isEqualTo(403);
        assertThat(refused.code()).isEqualTo("work_heads_only");
    }

    @Test
    void changesLeaveADotACountAndANotice() throws Exception {
        var device = subscribe(worker);
        FakeAios.work("GET /feed", 200, feed(5));
        assertThat(work.syncChanges()).as("第一次只记下到哪里").isZero();

        FakeAios.work("GET /feed", 200, feed(7, notice(6, ITEM, "assigned", workerEmail), notice(7, OTHER, "assigned", workerEmail)));
        try (var socket = StompTestClient.connect(port, worker, "http://localhost:" + port)) {
            assertThat(work.syncChanges()).isEqualTo(2);
            assertThat(socket.await(e -> "work.changed".equals(e.path("type").asString()))).isNotNull();
        }
        assertThat(FakeAios.asked().getLast().path()).isEqualTo("/feed?after=5");
        // 一次派的两项只弹一条，点开是工作表
        var pushed = pushes.await(device, 1).getFirst().payload();
        assertThat(pushed.path("title").asString()).isEqualTo("Daniel 派了新工作，2 项");
        assertThat(pushed.path("url").asString()).isEqualTo("/work");
        assertThat(unread(worker)).isEqualTo(2);

        // 打开「工作」：数字没了，红点还在；点开一项，那一项的红点没了
        worker.post("/api/work/seen", Map.of());
        assertThat(unread(worker)).isZero();
        FakeAios.work("GET /board", 200, Map.of("mine", Map.of("items", List.of(Map.of("id", ITEM), Map.of("id", OTHER))),
            "queue", List.of(), "toShare", List.of(), "late", List.of(), "emails", Map.of()));
        assertThat(worker.get("/api/work").json().path("fresh").size()).isEqualTo(2);
        assertThat(worker.post("/api/work/items/" + ITEM + "/opened", Map.of()).status()).isEqualTo(204);
        var fresh = worker.get("/api/work").json().path("fresh");
        assertThat(fresh.size()).isEqualTo(1);
        assertThat(fresh.get(0).asString()).isEqualTo(OTHER);
    }

    @Test
    void theNextChangeClearsTheOtherSideAndQuietOnesDoNotPop() {
        var device = subscribe(head);
        FakeAios.work("GET /feed", 200, feed(0));
        work.syncChanges();
        FakeAios.work("GET /feed", 200, feed(1, notice(1, ITEM, "submitted", headEmail)));
        work.syncChanges();
        assertThat(unread(head)).isEqualTo(1);
        var pushed = pushes.await(device, 1).getFirst().payload();
        assertThat(pushed.path("url").asString()).isEqualTo("/work?item=" + ITEM);

        // 退回了：Head 那边的「等你验收」没了，员工那边多一个
        FakeAios.work("GET /feed", 200, feed(2, notice(2, ITEM, "returned", workerEmail)));
        work.syncChanges();
        assertThat(unread(head)).isZero();
        assertThat(unread(worker)).isEqualTo(1);

        // 固定工作自己出现：有红点，不弹
        var quiet = notice(3, OTHER, "repeated", headEmail);
        quiet.put("quiet", true);
        FakeAios.work("GET /feed", 200, feed(3, quiet));
        assertThat(work.syncChanges()).isZero();
        assertThat(unread(head)).isEqualTo(1);
        assertThat(pushes.to(device)).hasSize(1);

        // 拿掉了：红点也没了
        FakeAios.work("GET /feed", 200, feed(4, notice(4, OTHER, "removed", headEmail)));
        work.syncChanges();
        assertThat(unread(head)).isZero();
    }

    @Test
    void refusalsKeepTheirReasonAndABrokenLinkDoesNotSignAnyoneOut() {
        FakeAios.work("POST /items/" + ITEM + "/submit", 409, Map.of("message", "work.changed"));
        var changed = worker.post("/api/work/items/" + ITEM + "/submit", Map.of("result", "做好了"));
        assertThat(changed.status()).isEqualTo(409);
        assertThat(changed.code()).isEqualTo("work_changed");
        assertThat(FakeAios.asked().getLast().body()).contains("做好了");

        FakeAios.work("GET /board", 401, Map.of("message", "work.chatKey"));
        var wrongKey = worker.get("/api/work");
        assertThat(wrongKey.status()).isEqualTo(503);
        assertThat(wrongKey.code()).isEqualTo("work_unavailable");

        FakeAios.work("GET /people", 502, Map.of());
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> work.syncPeople()).isInstanceOf(app.chat.shared.web.ApiException.class);
        assertThat(worker.get("/api/work/summary").json().path("enabled").asBoolean()).as("连不上时名单不变").isTrue();
    }

    @Test
    void morningsAreMatchedByEmail() {
        FakeAios.work("GET /digest", 200, Map.of("today", "2027-01-04", "people", List.of(
            Map.of("email", workerEmail, "late", 1, "today", 0, "tomorrow", 0, "title", "修摄像头", "item", ITEM, "team", List.of(), "going", List.of()),
            Map.of("email", "nobody@example.test", "late", 1, "today", 0, "tomorrow", 0, "team", List.of(), "going", List.of()))));
        var now = mornings.now();
        assertThat(now).hasSize(1);
        assertThat(now.get(UUID.fromString(idOf(worker))).title()).isEqualTo("修摄像头");
    }

    @Test
    void aQuestionCarriesTheWorkCard() {
        var chat = worker.post("/api/chats", Map.of("userIds", List.of(idOf(head)))).json().path("id").asString();
        var card = new HashMap<String, Object>(Map.of("itemId", ITEM, "title", "修摄像头", "priority", "urgent", "color", "#f04858",
            "status", "returned", "due", "2027-01-05", "content", "收银台上面那台"));
        var sent = worker.post("/api/conversations/" + chat + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "要换新的吗？", "workCard", card));
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);
        var seen = head.get("/api/conversations/" + chat + "/messages").body();
        assertThat(seen).contains("\"workCard\"", "收银台上面那台", "要换新的吗？");

        // 只有卡片没有问题、颜色不对的都不收
        assertThat(worker.post("/api/conversations/" + chat + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "", "workCard", card)).status()).isEqualTo(400);
        card.put("color", "red; background: url(x)");
        assertThat(worker.post("/api/conversations/" + chat + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "？", "workCard", card)).status()).isEqualTo(400);
    }

    private static int unread(ApiClient who) {
        return who.get("/api/work/summary").json().path("unread").asInt();
    }

    @SafeVarargs
    private static Map<String, Object> feed(long last, Map<String, Object>... notices) {
        return Map.of("last", last, "more", false, "notices", List.of(notices));
    }

    private static Map<String, Object> notice(long id, String item, String kind, String to) {
        var notice = new HashMap<String, Object>(Map.of("id", id, "at", Instant.now().toString(), "item", item, "kind", kind,
            "title", "修摄像头", "due", "2027-01-05", "actor", "Daniel", "detail", Map.of(), "quiet", false));
        notice.put("to", new ArrayList<>(List.of(to)));
        notice.put("watch", new ArrayList<>(List.of(to)));
        return notice;
    }

    private static String subscribe(ApiClient who) {
        try {
            var endpoint = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
            var generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            var point = ((ECPublicKey) generator.generateKeyPair().getPublic()).getW();
            var raw = new byte[65];
            raw[0] = 4;
            pad(point.getAffineX().toByteArray(), raw, 1);
            pad(point.getAffineY().toByteArray(), raw, 33);
            var url = Base64.getUrlEncoder().withoutPadding();
            var saved = who.post("/api/notifications/subscriptions", Map.of("endpoint", endpoint,
                "keys", Map.of("p256dh", url.encodeToString(raw), "auth", url.encodeToString(new byte[16]))));
            assertThat(saved.status()).as(saved.body()).isBetween(200, 299);
            return endpoint;
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void pad(byte[] from, byte[] to, int at) {
        int skip = Math.max(0, from.length - 32);
        System.arraycopy(from, skip, to, at + 32 - (from.length - skip), from.length - skip);
    }
}
