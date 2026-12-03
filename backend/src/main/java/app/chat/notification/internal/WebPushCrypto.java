package app.chat.notification.internal;

import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * 浏览器推送要用的两样加密，只用 JDK 自带的算法，不引第三方库：
 * <ul>
 *   <li>消息内容加密（RFC 8291，aes128gcm）：推送服务（Google、Mozilla、微软、苹果）只转发，看不到内容；</li>
 *   <li>VAPID 签名（RFC 8292）：证明推送是我们的服务器发的，浏览器订阅时绑定了我们的公钥。</li>
 * </ul>
 */
final class WebPushCrypto {

    /** 每条记录的长度上限（aes128gcm 的 rs）。推送内容最多 4 KB，一条记录就够 */
    static final int RECORD_SIZE = 4096;

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final ECParameterSpec P256;

    static {
        try {
            var parameters = AlgorithmParameters.getInstance("EC");
            parameters.init(new ECGenParameterSpec("secp256r1"));
            P256 = parameters.getParameterSpec(ECParameterSpec.class);
        } catch (GeneralSecurityException e) {
            throw new ExceptionInInitializerError(e);
        }
    }

    private WebPushCrypto() {
    }

    static KeyPair generateKeyPair() {
        try {
            var generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"), RANDOM);
            return generator.generateKeyPair();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 65 字节的未压缩公钥（0x04 + x + y），浏览器给的 p256dh 就是这个格式 */
    static ECPublicKey publicKey(byte[] raw) {
        if (raw.length != 65 || raw[0] != 0x04) {
            throw new IllegalArgumentException("Not an uncompressed P-256 point");
        }
        var x = new BigInteger(1, Arrays.copyOfRange(raw, 1, 33));
        var y = new BigInteger(1, Arrays.copyOfRange(raw, 33, 65));
        try {
            return (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(new ECPoint(x, y), P256));
        } catch (GeneralSecurityException e) {
            throw new IllegalArgumentException("Invalid P-256 point", e);
        }
    }

    static ECPrivateKey privateKey(byte[] raw) {
        try {
            return (ECPrivateKey) KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(new BigInteger(1, raw), P256));
        } catch (GeneralSecurityException e) {
            throw new IllegalArgumentException("Invalid P-256 private key", e);
        }
    }

    static byte[] raw(ECPublicKey key) {
        var out = new byte[65];
        out[0] = 0x04;
        copyFixed(key.getW().getAffineX(), out, 1);
        copyFixed(key.getW().getAffineY(), out, 33);
        return out;
    }

    static byte[] raw(ECPrivateKey key) {
        var out = new byte[32];
        copyFixed(key.getS(), out, 0);
        return out;
    }

    /** 把大整数写成正好 32 字节（BigInteger 可能多一个符号字节，也可能少前导零） */
    private static void copyFixed(BigInteger value, byte[] out, int offset) {
        var bytes = value.toByteArray();
        int start = Math.max(0, bytes.length - 32);
        int length = bytes.length - start;
        System.arraycopy(bytes, start, out, offset + 32 - length, length);
    }

    /** 加密一条推送内容，每次用新的临时密钥和盐 */
    static byte[] encrypt(byte[] plaintext, byte[] receiverPublic, byte[] authSecret) {
        var salt = new byte[16];
        RANDOM.nextBytes(salt);
        return encrypt(plaintext, receiverPublic, authSecret, generateKeyPair(), salt);
    }

    /** RFC 8291 第 3.4 节。临时密钥和盐由调用方给，测试里用 RFC 的示例值核对 */
    static byte[] encrypt(byte[] plaintext, byte[] receiverPublic, byte[] authSecret, KeyPair sender, byte[] salt) {
        if (plaintext.length + 1 + 16 > RECORD_SIZE) {
            throw new IllegalArgumentException("Push payload too large");
        }
        try {
            var agreement = KeyAgreement.getInstance("ECDH");
            agreement.init(sender.getPrivate());
            agreement.doPhase(publicKey(receiverPublic), true);
            byte[] ecdhSecret = agreement.generateSecret();
            byte[] senderPublic = raw((ECPublicKey) sender.getPublic());

            byte[] prkKey = hmac(authSecret, ecdhSecret);
            byte[] keyInfo = concat("WebPush: info".getBytes(StandardCharsets.US_ASCII), new byte[] {0},
                receiverPublic, senderPublic, new byte[] {1});
            byte[] ikm = hmac(prkKey, keyInfo);
            byte[] prk = hmac(salt, ikm);
            byte[] cek = Arrays.copyOf(hmac(prk, info("Content-Encoding: aes128gcm")), 16);
            byte[] nonce = Arrays.copyOf(hmac(prk, info("Content-Encoding: nonce")), 12);

            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(cek, "AES"), new GCMParameterSpec(128, nonce));
            // 0x02：最后一条记录的分隔符，后面不加填充
            byte[] ciphertext = cipher.doFinal(concat(plaintext, new byte[] {2}));

            var header = ByteBuffer.allocate(16 + 4 + 1 + senderPublic.length);
            header.put(salt).putInt(RECORD_SIZE).put((byte) senderPublic.length).put(senderPublic);
            return concat(header.array(), ciphertext);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * VAPID 的 JWT（ES256）。audience 是推送地址的源（https://fcm.googleapis.com 这种），
     * subject 是出问题时推送服务能联系到我们的地址（mailto: 或 https:）。
     */
    static String vapidJwt(String audience, String subject, long expiresAtEpochSeconds, ECPrivateKey key) {
        String header = base64("{\"typ\":\"JWT\",\"alg\":\"ES256\"}".getBytes(StandardCharsets.UTF_8));
        String claims = base64(("{\"aud\":\"" + audience + "\",\"exp\":" + expiresAtEpochSeconds + ",\"sub\":\""
            + subject + "\"}").getBytes(StandardCharsets.UTF_8));
        String unsigned = header + "." + claims;
        try {
            // P1363 格式就是 JWT 要的 r||s 各 32 字节，不是 Java 默认的 DER
            var signer = Signature.getInstance("SHA256withECDSAinP1363Format");
            signer.initSign(key);
            signer.update(unsigned.getBytes(StandardCharsets.US_ASCII));
            return unsigned + "." + base64(signer.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    static String base64(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** 浏览器给的 base64url 有时带 = 有时不带，都接受 */
    static byte[] unbase64(String text) {
        return Base64.getUrlDecoder().decode(text.strip().replace('+', '-').replace('/', '_').replace("=", ""));
    }

    private static byte[] info(String label) {
        return concat(label.getBytes(StandardCharsets.US_ASCII), new byte[] {0, 1});
    }

    private static byte[] hmac(byte[] key, byte[] data) throws GeneralSecurityException {
        var mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data);
    }

    private static byte[] concat(byte[]... parts) {
        var out = new ByteArrayOutputStream();
        for (var part : parts) {
            out.writeBytes(part);
        }
        return out.toByteArray();
    }
}
