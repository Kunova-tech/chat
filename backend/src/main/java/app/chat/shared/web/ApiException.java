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

    public ApiException(HttpStatus status, String code, String message) {
        this(status, code, message, null);
    }

    private ApiException(HttpStatus status, String code, String message, Long retryAfterSeconds) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public static ApiException tooManyAttempts(long retryAfterSeconds) {
        return new ApiException(HttpStatus.TOO_MANY_REQUESTS, "too_many_attempts",
            "Too many attempts, try again later", Math.max(1, retryAfterSeconds));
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

    public Long retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
