package app.chat.identity.internal;

import app.chat.shared.image.Images;
import app.chat.shared.web.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;

/**
 * 封面照片、聊天背景图片上传时共用的一步：只认 JPEG、PNG（看文件头），按 EXIF 转正、缩到最长边 maxSide，存成不带元数据的 JPEG。
 * 超过 10 MB：413 file_too_large；不是图片或解不开：400 invalid_image。
 */
final class PhotoUpload {

    static final long MAX_BYTES = 10L * 1024 * 1024;
    /** 超过这么多像素就隔行隔列读，免得一张图占太多内存 */
    private static final long MAX_DECODE_PIXELS = 24_000_000L;
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png");

    private PhotoUpload() {
    }

    static byte[] jpeg(MultipartFile file, int maxSide) {
        var bytes = read(file);
        var mime = Images.sniff(bytes, bytes.length);
        if (mime == null || !TYPES.contains(mime)) {
            throw invalidImage();
        }
        byte[] jpeg;
        try {
            var size = Images.size(new ByteArrayInputStream(bytes));
            int orientation = mime.equals("image/jpeg") ? Images.exifOrientation(bytes, bytes.length) : 1;
            jpeg = Images.screenJpeg(new ByteArrayInputStream(bytes), size, orientation, maxSide, MAX_DECODE_PIXELS);
        } catch (IOException | RuntimeException e) {
            throw invalidImage();
        }
        if (jpeg == null) {
            // 太大解不开，或者带透明通道（浏览器传来的都是 JPEG，不会走到这里）
            throw invalidImage();
        }
        return jpeg;
    }

    private static byte[] read(MultipartFile file) {
        if (file.getSize() > MAX_BYTES) {
            throw tooLarge();
        }
        byte[] bytes;
        try (InputStream in = file.getInputStream()) {
            bytes = in.readNBytes((int) MAX_BYTES + 1);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        if (bytes.length > MAX_BYTES) {
            throw tooLarge();
        }
        return bytes;
    }

    private static ApiException invalidImage() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_image", "The picture must be a JPEG or PNG image");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "The picture can be at most 10 MB");
    }
}
