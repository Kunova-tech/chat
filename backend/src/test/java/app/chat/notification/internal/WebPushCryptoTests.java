package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.Signature;
import java.util.Base64;
import org.junit.jupiter.api.Test;

class WebPushCryptoTests {

    private static byte[] b64(String text) {
        return WebPushCrypto.unbase64(text);
    }

    /** RFC 8291 第 5 节的示例：同样的钥匙和盐，加密结果要一字不差 */
    @Test
    void matchesTheRfc8291Example() {
        var sender = new KeyPair(
            WebPushCrypto.publicKey(b64("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8")),
            WebPushCrypto.privateKey(b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")));
        var receiverPublic = b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
        var authSecret = b64("BTBZMqHH6r4Tts7J_aSIgg");
        var salt = b64("DGv6ra1nlYgDCS1FRnbzlw");

        var body = WebPushCrypto.encrypt("When I grow up, I want to be a watermelon".getBytes(StandardCharsets.US_ASCII),
            receiverPublic, authSecret, sender, salt);

        assertThat(WebPushCrypto.base64(body)).isEqualTo(
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml"
                + "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT"
                + "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
    }

    @Test
    void rawKeysRoundTrip() {
        for (int i = 0; i < 20; i++) {
            var pair = WebPushCrypto.generateKeyPair();
            var raw = WebPushCrypto.raw((java.security.interfaces.ECPublicKey) pair.getPublic());
            assertThat(raw).hasSize(65);
            assertThat(WebPushCrypto.raw(WebPushCrypto.publicKey(raw))).isEqualTo(raw);
            var privateRaw = WebPushCrypto.raw((java.security.interfaces.ECPrivateKey) pair.getPrivate());
            assertThat(privateRaw).hasSize(32);
        }
    }

    @Test
    void rejectsKeysThatAreNotP256Points() {
        assertThatThrownBy(() -> WebPushCrypto.publicKey(new byte[65])).isInstanceOf(IllegalArgumentException.class);
        var notOnCurve = new byte[65];
        notOnCurve[0] = 4;
        notOnCurve[64] = 1;
        assertThatThrownBy(() -> WebPushCrypto.encrypt(new byte[] {1}, notOnCurve, new byte[16]))
            .isInstanceOf(RuntimeException.class);
    }

    @Test
    void vapidTokensAreSignedWithTheServerKey() throws Exception {
        var pair = WebPushCrypto.generateKeyPair();
        var jwt = WebPushCrypto.vapidJwt("https://fcm.googleapis.com", "mailto:admin@example.com", 1_900_000_000L,
            (java.security.interfaces.ECPrivateKey) pair.getPrivate());
        var parts = jwt.split("\\.");
        assertThat(parts).hasSize(3);
        var claims = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
        assertThat(claims).isEqualTo("{\"aud\":\"https://fcm.googleapis.com\",\"exp\":1900000000,\"sub\":\"mailto:admin@example.com\"}");
        var signature = Base64.getUrlDecoder().decode(parts[2]);
        assertThat(signature).hasSize(64);
        var verifier = Signature.getInstance("SHA256withECDSAinP1363Format");
        verifier.initVerify(pair.getPublic());
        verifier.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
        assertThat(verifier.verify(signature)).isTrue();
    }

    @Test
    void refusesPayloadsBiggerThanOneRecord() {
        var receiver = WebPushCrypto.raw((java.security.interfaces.ECPublicKey) WebPushCrypto.generateKeyPair().getPublic());
        assertThatThrownBy(() -> WebPushCrypto.encrypt(new byte[4096], receiver, new byte[16]))
            .isInstanceOf(IllegalArgumentException.class);
        assertThat(WebPushCrypto.encrypt(new byte[3000], receiver, new byte[16])).hasSize(16 + 4 + 1 + 65 + 3000 + 1 + 16);
    }
}
