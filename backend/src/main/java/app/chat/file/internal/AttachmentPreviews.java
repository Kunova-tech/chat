package app.chat.file.internal;

import app.chat.file.FileStorage;
import app.chat.file.internal.AttachmentRepository.AttachmentRow;
import app.chat.shared.web.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

/**
 * 在聊天里直接打开附件（ADR-0038）：PDF 给原文件；Word、PPT（和 xls、csv 这些老表格）转成 PDF；xlsx 读成表格（JSON）。
 * 第一次打开时做，存成文件记在 attachments.preview_key，以后直接给。能不能看和下载一样（{@link AttachmentService#download}）。
 * 都不放在事务里：转换可能要几十秒，不占着数据库连接。
 */
@Service
class AttachmentPreviews {

    /** 读成表格的几种；别的表格格式（xls、ods、csv）转成 PDF */
    static final Set<String> SHEETS = Set.of("xlsx", "xlsm", "xltx", "xltm");

    private static final JsonMapper JSON = JsonMapper.builder()
        .changeDefaultPropertyInclusion(v -> v.withValueInclusion(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL))
        .build();

    record Preview(AttachmentRow row, String key) {
    }

    private interface Maker {
        byte[] make() throws IOException;
    }

    private final AttachmentService service;
    private final AttachmentRepository attachments;
    private final FileStorage storage;
    private final DocumentPreviews documents;
    private final SheetGrids grids;

    AttachmentPreviews(AttachmentService service, AttachmentRepository attachments, FileStorage storage,
                       DocumentPreviews documents, SheetGrids grids) {
        this.service = service;
        this.attachments = attachments;
        this.storage = storage;
        this.documents = documents;
        this.grids = grids;
    }

    static boolean sheet(AttachmentRow row) {
        return SHEETS.contains(DocumentPreviews.extension(row.fileName()));
    }

    static boolean pdf(AttachmentRow row) {
        return "application/pdf".equals(row.mimeType());
    }

    /** 一页一页看的：PDF 和转成 PDF 的 */
    static boolean paged(AttachmentRow row) {
        return pdf(row) || !sheet(row) && DocumentPreviews.OFFICE.contains(DocumentPreviews.extension(row.fileName()));
    }

    /** 415 no_preview：这种文件不能这样看；413 preview_too_large；503 preview_unavailable；422 preview_failed */
    Preview pages(UUID attachmentId, UUID userId, Integer version) throws IOException {
        var row = service.readable(attachmentId, userId, version);
        if (pdf(row)) {
            return new Preview(row, row.objectKey());
        }
        if (!paged(row)) {
            throw noPreview();
        }
        return prepared(row, () -> {
            try (var in = storage.open(row.objectKey())) {
                return documents.toPdf(in, DocumentPreviews.extension(row.fileName()));
            }
        });
    }

    Preview sheets(UUID attachmentId, UUID userId, Integer version) throws IOException {
        var row = service.readable(attachmentId, userId, version);
        if (!sheet(row)) {
            throw noPreview();
        }
        return prepared(row, () -> {
            var path = storage.localPath(row.objectKey());
            if (path != null) {
                return JSON.writeValueAsBytes(grids.read(path));
            }
            Path copy = Files.createTempFile("sheet", ".xlsx");
            try (var in = storage.open(row.objectKey())) {
                Files.copy(in, copy, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                return JSON.writeValueAsBytes(grids.read(copy));
            } finally {
                Files.deleteIfExists(copy);
            }
        });
    }

    private Preview prepared(AttachmentRow row, Maker maker) throws IOException {
        var cached = attachments.previewKey(row.id(), row.version());
        if (cached.isPresent()) {
            return new Preview(row, cached.get());
        }
        if (row.size() > DocumentPreviews.MAX_SOURCE_BYTES) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "preview_too_large",
                "Files over 50 MB can't be opened here; download it instead");
        }
        var made = maker.make();
        var key = storage.newKey();
        storage.store(key, new ByteArrayInputStream(made), DocumentPreviews.MAX_PDF_BYTES);
        if (attachments.setPreview(row.id(), row.version(), key)) {
            return new Preview(row, key);
        }
        // 同时有人也在做，他的先存上了：用他的。做的时候消息撤回了：附件没了，404
        storage.delete(key);
        return new Preview(row, attachments.previewKey(row.id(), row.version()).orElseThrow(AttachmentService::notFound));
    }

    private static ApiException noPreview() {
        return new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "no_preview", "This file can't be opened here");
    }
}
