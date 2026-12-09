package app.chat.shared.web;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;

@RestControllerAdvice
class ApiExceptionHandler {

    @ExceptionHandler(ApiException.class)
    ResponseEntity<ApiError> handle(ApiException e) {
        var response = ResponseEntity.status(e.status());
        if (e.retryAfterSeconds() != null) {
            response.header(HttpHeaders.RETRY_AFTER, String.valueOf(e.retryAfterSeconds()));
        }
        return response.body(new ApiError(e.code(), e.getMessage(), e.fields()));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<ApiError> handle(MethodArgumentNotValidException e) {
        Map<String, String> fields = new LinkedHashMap<>();
        e.getBindingResult().getFieldErrors()
            .forEach(error -> fields.putIfAbsent(error.getField(), fieldCode(error.getCode())));
        return ResponseEntity.badRequest()
            .body(new ApiError("validation_failed", "Some fields are not valid", fields));
    }

    @ExceptionHandler(HandlerMethodValidationException.class)
    ResponseEntity<ApiError> handle(HandlerMethodValidationException e) {
        return ResponseEntity.badRequest()
            .body(new ApiError("validation_failed", "Some parameters are not valid"));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ApiError> handle(HttpMessageNotReadableException e) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
            .body(new ApiError("malformed_request", "Request body is not valid JSON"));
    }

    /** 上传的文件超过 spring.servlet.multipart 的上限（100 MB，视频附件的上限；别的文件由各自的接口再按类型查） */
    @ExceptionHandler(org.springframework.web.multipart.MaxUploadSizeExceededException.class)
    ResponseEntity<ApiError> handle(org.springframework.web.multipart.MaxUploadSizeExceededException e) {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
            .body(new ApiError("file_too_large", "Files can be at most 25 MB (videos 100 MB)"));
    }

    /** multipart 请求里没有 file 这一项 */
    @ExceptionHandler(org.springframework.web.multipart.support.MissingServletRequestPartException.class)
    ResponseEntity<ApiError> handle(org.springframework.web.multipart.support.MissingServletRequestPartException e) {
        return ResponseEntity.badRequest().body(new ApiError("validation_failed", "A file is required"));
    }

    /** 把 Bean Validation 的注解名换成前端认识的错误码。 */
    private static String fieldCode(String constraint) {
        if (constraint == null) {
            return "invalid";
        }
        return switch (constraint) {
            case "NotBlank", "NotNull", "NotEmpty" -> "required";
            case "Email" -> "invalid_email";
            case "Size", "Length" -> "length";
            case "Min", "Max", "Positive" -> "out_of_range";
            default -> "invalid";
        };
    }
}
