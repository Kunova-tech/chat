package app.chat.file.internal;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 和文档服务器之间的签名（JWT，HS256）：编辑器的配置、取文件的地址由我们签，存文件的回调由它签 */
@Component
@EnableConfigurationProperties(OfficeProperties.class)
class OfficeTokens {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String HEADER = B64.encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));

    private final OfficeProperties props;

    OfficeTokens(OfficeProperties props) {
        this.props = props;
    }

    String sign(Map<String, Object> claims) {
        var content = HEADER + "." + B64.encodeToString(JSON.writeValueAsBytes(claims));
        return content + "." + mac(content);
    }

    /** 签名对、没过期才有内容；没配在线编辑时一律没有 */
    Optional<JsonNode> verify(String token) {
        if (token == null || !props.configured()) {
            return Optional.empty();
        }
        var parts = token.split("[.]", -1);
        if (parts.length != 3 || !MessageDigest.isEqual(mac(parts[0] + "." + parts[1]).getBytes(StandardCharsets.UTF_8),
            parts[2].getBytes(StandardCharsets.UTF_8))) {
            return Optional.empty();
        }
        try {
            var claims = JSON.readTree(Base64.getUrlDecoder().decode(parts[1]));
            var exp = claims.path("exp");
            return exp.isNumber() && exp.asLong() <= Instant.now().getEpochSecond() ? Optional.empty() : Optional.of(claims);
        } catch (RuntimeException e) {
            return Optional.empty();
        }
    }

    private String mac(String content) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(props.secret().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return B64.encodeToString(mac.doFinal(content.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("sign failed", e);
        }
    }
}
