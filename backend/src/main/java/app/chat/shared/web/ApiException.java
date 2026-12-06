package app.chat.shared.web;

import org.springframework.http.HttpStatus;

/**
 * 业务错误。返回给前端 { "code": ..., "message": ... }，前端按 code 判断。
 * message 只写给开发者看的说明，不放用户输入的内容。
 */
public class ApiException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final Long retryAfterSeconds;
    private final java.util.Map<String, String> fields;

    public ApiException(HttpStatus status, String code, String message) {
        this(status, code, message, null, null);
    }

    private ApiException(HttpStatus status, String code, String message, Long retryAfterSeconds,
                         java.util.Map<String, String> fields) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
        this.fields = fields;
    }

    public static ApiException tooManyAttempts(long retryAfterSeconds) {
        return new ApiException(HttpStatus.TOO_MANY_REQUESTS, "too_many_attempts",
            "Too many attempts, try again later", Math.max(1, retryAfterSeconds), null);
    }

    /** 400 validation_failed，指出是哪个字段的问题（fields 里 字段名 -> 错误码）。 */
    public static ApiException invalidField(String field, String fieldCode, String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", message, null,
            java.util.Map.of(field, fieldCode));
    }

    public static ApiException forbidden() {
        return new ApiException(HttpStatus.FORBIDDEN, "forbidden", "Your role cannot do this");
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    public java.util.Map<String, String> fields() {
        return fields;
    }

    public Long retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
