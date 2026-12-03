package app.chat.shared.web;

import java.util.Map;

/** 所有错误响应的格式，见 docs/api/openapi.yaml 的 Error。 */
public record ApiError(String code, String message, Map<String, String> fields) {

    public ApiError(String code, String message) {
        this(code, message, null);
    }
}
