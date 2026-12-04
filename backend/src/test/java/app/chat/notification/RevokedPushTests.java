package app.chat.notification;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 被停用的员工不再收到浏览器推送：停用时删掉他所有的推送订阅，发推送前也按账号状态再过滤一次
 * （推送里有消息开头一段，没登录的人不能再看到）。推送服务换成了 RecordingPushGateway。
 */
class RevokedPushTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    record Person(UUID id, ApiClient client) {
    }

    @Test
    void disabledEmployeeGetsNoPushAndLosesSubscriptions() throws Exception {
        var code = "acme-" + UUID.randomUUID().toString().substring(0, 8);
        var admin = person(code, "Admin");
        accounts.makeSuperadmin(admin.id());
        var sender = person(code, "Sender");
        var receiver = person(code, "Receiver");
        var witness = person(code, "Witness");
        var teamId = sender.client().post("/api/teams", Map.of("name", "Push")).json().path("id").asString();
        join(sender, teamId, receiver);
        join(sender, teamId, witness);
        var receiverEndpoint = subscribe(receiver.client());
        var witnessEndpoint = subscribe(witness.client());
        var toReceiver = dm(sender, teamId, receiver);
        send(sender, toReceiver, "停用前");
        pushes.await(receiverEndpoint, 1);

        var res = admin.client().post("/api/admin/employees/" + receiver.id() + "/disable", null);
        assertThat(res.status()).as(res.body()).isEqualTo(204);

        assertThat(subscriptionCount(receiver.id())).isZero();
        // 万一停用后又冒出一个订阅（比如同时有请求在订阅），发推送时也要挡住
        var lateEndpoint = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
                VALUES (:id, :user, :endpoint, 'p256dh', 'auth')
                """)
            .param("id", UUID.randomUUID()).param("user", receiver.id()).param("endpoint", lateEndpoint)
            .update();

        send(sender, toReceiver, "停用后的秘密");
        // 再给能用的同事发一条私聊，等它到了，上一条要是会推送也早就到了
        send(sender, dm(sender, teamId, witness), "flush");
        pushes.await(witnessEndpoint, 1);

        assertThat(pushes.to(receiverEndpoint)).hasSize(1);
        assertThat(pushes.to(lateEndpoint)).isEmpty();
    }

    private Person person(String code, String displayName) {
        var username = "u" + UUID.randomUUID().toString().substring(0, 8);
        var id = accounts.employee(code, username, uniqueEmail(username), displayName);
        return new Person(id, signedIn(username + "@" + code));
    }

    private static void join(Person owner, String teamId, Person member) {
        var url = owner.client().post("/api/teams/" + teamId + "/invites",
            Map.of("role", "member", "expiresInHours", 24)).json().path("url").asString();
        assertThat(member.client().post("/api/invites/" + url.substring(url.lastIndexOf('/') + 1) + "/accept", null)
            .status()).isEqualTo(200);
    }

    private static String dm(Person from, String teamId, Person to) {
        return from.client().post("/api/teams/" + teamId + "/direct", Map.of("userIds", List.of(to.id().toString())))
            .json().path("id").asString();
    }

    private static void send(Person from, String conversationId, String body) {
        var res = from.client().post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", body));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
    }

    private int subscriptionCount(UUID userId) {
        return jdbc.sql("SELECT count(*) FROM push_subscriptions WHERE user_id = :user").param("user", userId)
            .query(Integer.class).single();
    }

    /** 像浏览器 pushManager.subscribe() 一样订阅，返回订阅地址（同 NotificationFlowTests）。 */
    private static String subscribe(ApiClient client) throws Exception {
        var endpoint = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        var key = (ECPublicKey) generator.generateKeyPair().getPublic();
        var raw = new byte[65];
        raw[0] = 4;
        var x = key.getW().getAffineX().toByteArray();
        var y = key.getW().getAffineY().toByteArray();
        System.arraycopy(x, Math.max(0, x.length - 32), raw, 1 + 32 - Math.min(32, x.length), Math.min(32, x.length));
        System.arraycopy(y, Math.max(0, y.length - 32), raw, 33 + 32 - Math.min(32, y.length), Math.min(32, y.length));
        var encoder = Base64.getUrlEncoder().withoutPadding();
        var res = client.post("/api/notifications/subscriptions", Map.of("endpoint", endpoint,
            "keys", Map.of("p256dh", encoder.encodeToString(raw), "auth", encoder.encodeToString(new byte[16]))));
        assertThat(res.status()).as(res.body()).isEqualTo(204);
        return endpoint;
    }
}
