package app.chat.file.internal;

import app.chat.file.internal.DriveRepository.ItemRow;
import app.chat.shared.web.ApiException;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * 把 Word、Excel、PPT 转成 PDF 给预览用（ADR-0028）：交给 Gotenberg（里面是 LibreOffice）转，转好的由调用方存起来。
 * Gotenberg 只在容器网络里（正式环境 http://docs:3000，开发 http://localhost:3100）；没配、连不上都回 503，
 * 只是这些文件不能预览，下载照常。日志只记大小和用时，不记文件名（ADR-0011）。
 */
@Component
class DocumentPreviews {

    private static final Logger log = LoggerFactory.getLogger(DocumentPreviews.class);

    /** 超过这么大的不转，只能下载（转得慢，占内存） */
    static final long MAX_SOURCE_BYTES = 50L * 1024 * 1024;
    /** 转出来的 PDF 最大多少 */
    static final long MAX_PDF_BYTES = 200L * 1024 * 1024;
    static final Set<String> OFFICE = Set.of("doc", "docx", "odt", "rtf", "xls", "xlsx", "ods", "csv", "ppt", "pptx",
        "odp");

    private final String url;
    private final HttpClient http;
    /** 同时最多转两个：LibreOffice 很吃内存，多了排队 */
    private final Semaphore slots = new Semaphore(2);

    DocumentPreviews(@Value("${chat.preview.url:}") String url) {
        this.url = url == null ? "" : url.strip().replaceAll("/+$", "");
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    }

    static String extension(String name) {
        int dot = name == null ? -1 : name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    static boolean pdf(ItemRow row) {
        return "application/pdf".equals(row.mimeType()) || extension(row.name()).equals("pdf");
    }

    static boolean office(ItemRow row) {
        return OFFICE.contains(extension(row.name()));
    }

    /** 能不能在页面里打开看：图片、视频、PDF、Office 文件 */
    static boolean previewable(ItemRow row) {
        return row.image() || row.video() || pdf(row) || office(row);
    }

    /** 转成 PDF，返回 PDF 的内容。source 由调用方关闭 */
    byte[] toPdf(InputStream source, String extension) throws IOException {
        if (url.isEmpty()) {
            throw unavailable();
        }
        var boundary = "chat-" + UUID.randomUUID();
        var body = new ByteArrayOutputStream();
        // 文件名只给扩展名（LibreOffice 靠它认格式），不把原来的名字发出去
        body.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"files\"; filename=\"document."
            + extension + "\"\r\nContent-Type: application/octet-stream\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        source.transferTo(body);
        body.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        var request = HttpRequest.newBuilder(URI.create(url + "/forms/libreoffice/convert"))
            .timeout(Duration.ofSeconds(100))
            .header("Content-Type", "multipart/form-data; boundary=" + boundary)
            .POST(HttpRequest.BodyPublishers.ofByteArray(body.toByteArray()))
            .build();
        long started = System.nanoTime();
        try {
            if (!slots.tryAcquire(60, TimeUnit.SECONDS)) {
                throw unavailable();
            }
            try {
                var response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
                try (var in = response.body()) {
                    if (response.statusCode() != 200) {
                        log.warn("preview.convert_failed status={}", response.statusCode());
                        throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "preview_failed",
                            "This file couldn't be turned into a preview");
                    }
                    var pdf = in.readNBytes((int) MAX_PDF_BYTES + 1);
                    if (pdf.length > MAX_PDF_BYTES) {
                        throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "preview_failed", "The preview is too large");
                    }
                    log.info("preview.converted in={} out={} ms={}", body.size(), pdf.length,
                        (System.nanoTime() - started) / 1_000_000);
                    return pdf;
                }
            } finally {
                slots.release();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException e) {
            log.warn("preview.converter_unreachable {}", e.getClass().getSimpleName());
            throw unavailable();
        }
    }

    static ApiException unavailable() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "preview_unavailable", "Previews aren't available right now");
    }
}
