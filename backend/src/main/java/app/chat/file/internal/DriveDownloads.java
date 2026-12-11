package app.chat.file.internal;

import app.chat.file.FileStorage;
import app.chat.file.internal.DriveRepository.ItemRow;
import app.chat.shared.web.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 网盘里的预览和打包下载（ADR-0028）。
 * 预览：PDF 直接给；Word、Excel、PPT 第一次预览时转成 PDF 存起来（preview_key），以后直接给；别的回 415。
 * 打包：选中的文件和文件夹（连同里面的）打成一个 zip 边打边下载，最多 2 GB。
 */
@Service
class DriveDownloads {

    private static final Logger log = LoggerFactory.getLogger(DriveDownloads.class);

    static final long MAX_ZIP_BYTES = 2L * 1024 * 1024 * 1024;
    static final int MAX_ZIP_ENTRIES = 10_000;
    static final int MAX_SELECTED = 500;

    record ZipEntrySpec(String path, String key) {
    }

    /** 要打包的东西（先算好、查好权限，再在事务外边打边写） */
    record ZipPlan(String fileName, List<ZipEntrySpec> entries, long bytes) {
    }

    private final DriveService service;
    private final DriveRepository drive;
    private final FileStorage storage;
    private final DocumentPreviews previews;
    private final DriveVersionRepository versions;

    DriveDownloads(DriveService service, DriveRepository drive, FileStorage storage, DocumentPreviews previews,
                   DriveVersionRepository versions) {
        this.service = service;
        this.versions = versions;
        this.drive = drive;
        this.storage = storage;
        this.previews = previews;
    }

    /**
     * 预览用的 PDF。不放在事务里：转换可能要几十秒，不占着数据库连接。
     * 看不到 404；不能预览 415 drive_no_preview；太大 413 drive_preview_too_large；转换服务不在 503 preview_unavailable
     */
    DriveService.Content preview(UUID itemId, UUID userId) throws IOException {
        var row = service.visibleRow(itemId, userId);
        if (row.folder()) {
            throw DriveService.notFound();
        }
        return pdfOf(row, row.objectKey(), row.previewKey(), key -> drive.setPreview(itemId, row.objectKey(), key),
            () -> drive.find(itemId).map(ItemRow::previewKey).orElse(null));
    }

    /** 旧版本的预览：和现在这一版一样，转好的 PDF 存在那个版本上 */
    DriveService.Content versionPreview(UUID itemId, UUID versionId, UUID userId) throws IOException {
        var row = service.visibleRow(itemId, userId);
        var version = versions.find(itemId, versionId).orElseThrow(DriveVersions::versionNotFound);
        var asRow = DriveVersions.asRow(row, version);
        return pdfOf(asRow, version.objectKey(), version.previewKey(), key -> versions.setPreview(versionId, key),
            () -> versions.find(itemId, versionId).map(DriveVersionRepository.VersionRow::previewKey).orElse(null));
    }

    /**
     * row 的名字和类型决定怎么预览：PDF 直接给 source；Office 用转好的 cached，没有就转了存上（save 返回 false
     * 是同时有人先存上了，或者文件已经换了：用 current 查到的）
     */
    private DriveService.Content pdfOf(ItemRow row, String source, String cached,
                                       java.util.function.Predicate<String> save,
                                       java.util.function.Supplier<String> current) throws IOException {
        if (DocumentPreviews.pdf(row)) {
            return new DriveService.Content(row, source, "application/pdf");
        }
        if (!DocumentPreviews.office(row)) {
            throw new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "drive_no_preview", "This file can't be previewed");
        }
        if (cached != null) {
            return new DriveService.Content(row, cached, "application/pdf");
        }
        if (row.size() > DocumentPreviews.MAX_SOURCE_BYTES) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "drive_preview_too_large",
                "Files over 50 MB can't be previewed; download it instead");
        }
        byte[] pdf;
        try (var in = storage.open(source)) {
            pdf = previews.toPdf(in, DocumentPreviews.extension(row.name()));
        }
        var key = storage.newKey();
        storage.store(key, new ByteArrayInputStream(pdf), DocumentPreviews.MAX_PDF_BYTES);
        if (!save.test(key)) {
            // 同时有人也在转，他的先存上了：用他的，自己这份删掉。文件刚换了新版本：这份也不留，这次照样给
            storage.delete(key);
            var existing = current.get();
            if (existing == null) {
                return new DriveService.Content(row, null, "application/pdf", pdf);
            }
            key = existing;
        }
        return new DriveService.Content(row, key, "application/pdf");
    }

    /** 查好权限、列出要打包的每个文件。看不到的一律 404 */
    @Transactional(readOnly = true)
    ZipPlan planZip(UUID userId, List<UUID> ids) {
        var unique = new ArrayList<>(new java.util.LinkedHashSet<>(ids));
        if (unique.isEmpty() || unique.size() > MAX_SELECTED) {
            throw ApiException.invalidField("ids", "invalid", "Pick 1 to " + MAX_SELECTED + " files or folders");
        }
        var entries = new ArrayList<ZipEntrySpec>();
        var names = new HashMap<String, Set<String>>();
        long[] bytes = {0};
        ItemRow first = null;
        for (var id : unique) {
            var row = service.visibleRow(id, userId);
            first = first == null ? row : first;
            add(row, "", entries, names, bytes, 0);
        }
        var fileName = unique.size() == 1 && first.folder() ? first.name() + ".zip" : "files.zip";
        return new ZipPlan(fileName, entries, bytes[0]);
    }

    private void add(ItemRow row, String dir, List<ZipEntrySpec> entries, Map<String, Set<String>> names, long[] bytes,
                     int depth) {
        if (entries.size() >= MAX_ZIP_ENTRIES || depth > DriveService.MAX_DEPTH + 1) {
            throw tooLarge();
        }
        var name = unique(names.computeIfAbsent(dir, k -> new HashSet<>()), row.name());
        if (!row.folder()) {
            bytes[0] += row.size();
            if (bytes[0] > MAX_ZIP_BYTES) {
                throw tooLarge();
            }
            entries.add(new ZipEntrySpec(dir + name, row.objectKey()));
            return;
        }
        var path = dir + name + "/";
        var children = drive.children(row.space(), row.id());
        if (children.isEmpty()) {
            entries.add(new ZipEntrySpec(path, null));
        }
        for (var c : children) {
            add(c.item(), path, entries, names, bytes, depth + 1);
        }
    }

    /** 同一个文件夹里名字一样（不分大小写）的加「 (1)」 */
    private static String unique(Set<String> taken, String name) {
        var candidate = name;
        int dot = name.lastIndexOf('.');
        for (int i = 1; !taken.add(candidate.toLowerCase(Locale.ROOT)); i++) {
            candidate = dot > 0 ? name.substring(0, dot) + " (" + i + ")" + name.substring(dot) : name + " (" + i + ")";
        }
        return candidate;
    }

    void writeZip(ZipPlan plan, OutputStream out) throws IOException {
        long started = System.nanoTime();
        try (var zip = new ZipOutputStream(out)) {
            zip.setLevel(1);
            for (var e : plan.entries()) {
                zip.putNextEntry(new ZipEntry(e.path()));
                if (e.key() != null) {
                    try (var in = storage.open(e.key())) {
                        in.transferTo(zip);
                    }
                }
                zip.closeEntry();
            }
        }
        log.info("drive.zipped entries={} bytes={} ms={}", plan.entries().size(), plan.bytes(),
            (System.nanoTime() - started) / 1_000_000);
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "drive_zip_too_large",
            "Downloads can be at most 2 GB or 10,000 files at once");
    }
}
