package app.chat.file.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/**
 * 在线编辑（ADR-0039）：给浏览器一份签过名的编辑器配置，文档服务器凭里面的地址来取文件，
 * 大家都关掉以后它把改好的文件地址发回来，我们取来存成新的一版。
 * 文档的 key 是「附件 id_第几版」，网盘和频道文件库里的是「drive-id_第几版」：同一版打开的人在同一场里一起改，存了新版 key 就换了。
 */
@Service
class OfficeEditing {

    private static final Logger log = LoggerFactory.getLogger(OfficeEditing.class);

    /** 文档服务器来取文件的地址管多久 */
    private static final Duration FILE_LINK = Duration.ofHours(1);

    record EditorRequest(boolean mobile, boolean dark, String lang) {
    }

    /** url 是编辑器所在的网站，config 原样交给编辑器（带签名，改了就不认）。locked 是为什么只能看（viewer、full），能改是 null */
    record Editor(String url, Map<String, Object> config, String locked) {
    }

    /** 网盘和频道文件库里的文件，key 前面多这几个字 */
    private static final String DRIVE = "drive-";

    /** 文档服务器来取的那份文件 */
    record Source(String key, long size) {
    }

    private final AttachmentVersions versions;
    private final DriveVersions driveVersions;
    private final AttachmentService service;
    private final AttachmentRepository attachments;
    private final UserDirectory directory;
    private final OfficeProperties props;
    private final OfficeTokens tokens;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    OfficeEditing(AttachmentVersions versions, DriveVersions driveVersions, AttachmentService service, AttachmentRepository attachments,
                  UserDirectory directory, OfficeProperties props, OfficeTokens tokens) {
        this.versions = versions;
        this.driveVersions = driveVersions;
        this.service = service;
        this.attachments = attachments;
        this.directory = directory;
        this.props = props;
        this.tokens = tokens;
    }

    Editor open(UUID attachmentId, UUID userId, EditorRequest request) {
        var row = versions.changeable(attachmentId, userId);
        return editor("file", "", row.id(), row.version(), row.fileName(), row.size(), userId, request, null);
    }

    /** 「文件」页里的（个人网盘、分享给我的、频道文件库）：看得到就能打开，不能改的只能看 */
    Editor openDrive(UUID itemId, UUID userId, EditorRequest request) {
        var open = driveVersions.openable(userId, itemId);
        var row = open.row();
        return editor("drive", DRIVE, row.id(), row.version(), row.name(), row.size(), userId, request, open.locked());
    }

    private Editor editor(String use, String prefix, UUID id, int version, String name, long size, UUID userId,
                          EditorRequest request, String locked) {
        boolean edit = locked == null;
        if (!props.configured()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "editing_unavailable", "Editing isn't set up");
        }
        if (size > DocumentPreviews.MAX_SOURCE_BYTES) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "preview_too_large", "Files over 50 MB can't be edited here");
        }
        var extension = DocumentPreviews.extension(name);
        var person = directory.findAll(List.of(userId)).get(userId);
        boolean english = request.lang() != null && request.lang().toLowerCase(Locale.ROOT).startsWith("en");
        var link = tokens.sign(Map.of("use", use, "id", id.toString(), "version", version,
            "exp", Instant.now().plus(FILE_LINK).getEpochSecond()));
        var config = new java.util.LinkedHashMap<String, Object>();
        config.put("type", request.mobile() ? "mobile" : "desktop");
        config.put("documentType", AttachmentVersions.EDITABLE.get(extension));
        config.put("width", "100%");
        config.put("height", "100%");
        config.put("document", Map.of(
            "fileType", extension,
            "key", prefix + id + "_" + version,
            "title", name,
            "url", props.callbackUrl() + "/api/office/file?token=" + link,
            // 编辑器自带的聊天关掉：旁边就是聊天室
            "permissions", Map.of("edit", edit, "fillForms", edit, "comment", edit, "review", edit, "download", true,
                "print", true, "chat", false)));
        config.put("editorConfig", Map.of(
            "mode", edit ? "edit" : "view",
            "lang", english ? "en" : "zh",
            "region", english ? "en-GB" : "zh-CN",
            "callbackUrl", props.callbackUrl() + "/api/office/callback",
            "user", Map.of("id", userId.toString(), "name", person == null ? "" : person.displayName()),
            "customization", customization(request.dark())));
        config.put("token", tokens.sign(config));
        return new Editor(props.url(), config, locked);
    }

    private static Map<String, Object> customization(boolean dark) {
        var look = new java.util.HashMap<String, Object>(Map.of("autosave", true, "forcesave", false, "compactHeader", true,
            "hideRightMenu", true, "feedback", false, "help", false, "features", Map.of("featuresTips", false),
            "uiTheme", dark ? "theme-dark" : "theme-light"));
        // 宏和插件不许运行：文件是别人发来的
        look.putAll(Map.of("macros", false, "macrosMode", "disable", "plugins", false));
        return look;
    }

    /** 文档服务器来取文件：地址里的签名对、没过期，文件还在 */
    Optional<Source> file(String token) {
        return tokens.verify(token).flatMap(c -> switch (c.path("use").asString("")) {
            case "file" -> attachments.find(UUID.fromString(c.path("id").asString()))
                .filter(a -> a.messageId() != null)
                .map(a -> service.atVersion(a, c.path("version").asInt()))
                .map(a -> new Source(a.objectKey(), a.size()));
            case "drive" -> driveVersions.atVersion(UUID.fromString(c.path("id").asString()), c.path("version").asInt())
                .map(i -> new Source(i.objectKey(), i.size()));
            default -> Optional.empty();
        });
    }

    /**
     * 文档服务器报告这份文件怎么样了。只认签名里的内容。2 是都关掉了、有改动；3 是它自己存的时候出了错，但能给多少给多少。
     * 别的（有人进来、没改就关了）不用管。返回 false 是没存成，它会把文件留着，下次打开接着改。
     */
    boolean callback(JsonNode body) {
        int status = body.path("status").asInt();
        if (status != 2 && status != 3) {
            return true;
        }
        var key = body.path("key").asString("");
        boolean inDrive = key.startsWith(DRIVE);
        UUID id;
        try {
            id = UUID.fromString(key.substring(inDrive ? DRIVE.length() : 0, Math.max(inDrive ? DRIVE.length() : 0, key.lastIndexOf('_'))));
        } catch (IllegalArgumentException e) {
            return false;
        }
        Path copy = null;
        try {
            copy = Files.createTempFile("office", ".tmp");
            fetch(body.path("url").asString(""), copy);
            boolean added = inDrive ? driveVersions.saveEdited(id, editor(body), copy) : versions.save(id, editor(body), copy);
            log.info("office.saved drive={} id={} status={} added={}", inDrive, id, status, added);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (IOException | RuntimeException e) {
            log.warn("office.save_failed drive={} id={} status={} error={}", inDrive, id, status, e.getClass().getSimpleName());
            return false;
        } finally {
            if (copy != null) {
                try {
                    Files.deleteIfExists(copy);
                } catch (IOException e) {
                    log.warn("office.temp_left");
                }
            }
        }
    }

    /** 只到我们自己的文档服务器取（用它给的路径，不用它给的主机名），不跟着跳转 */
    private void fetch(String url, Path target) throws IOException, InterruptedException {
        var from = URI.create(url);
        var path = from.getRawPath();
        if (path == null || !path.startsWith("/cache/files/") || path.contains("..")) {
            throw new IOException("unexpected path");
        }
        var request = HttpRequest.newBuilder(URI.create(props.apiUrl() + path
                + (from.getRawQuery() == null ? "" : "?" + from.getRawQuery())))
            .timeout(Duration.ofSeconds(60)).GET().build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
        try (var in = response.body(); var out = Files.newOutputStream(target, StandardOpenOption.TRUNCATE_EXISTING)) {
            if (response.statusCode() != 200) {
                throw new IOException("status " + response.statusCode());
            }
            var head = in.readNBytes(4);
            // Office 文件是 zip，PDF 以 %PDF 开头；别的（比如一页报错）不能当成新的一版
            if (head.length < 4 || !(head[0] == 'P' && head[1] == 'K' || head[0] == '%' && head[1] == 'P')) {
                throw new IOException("not a document");
            }
            out.write(head);
            long left = DocumentPreviews.MAX_PDF_BYTES - head.length;
            var buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) {
                left -= n;
                if (left < 0) {
                    throw new IOException("too large");
                }
                out.write(buffer, 0, n);
            }
        }
    }

    /** 最后改的人（users 里第一个）；认不出就空着 */
    private UUID editor(JsonNode body) {
        try {
            var id = UUID.fromString(body.path("users").path(0).asString(""));
            return directory.findAll(List.of(id)).containsKey(id) ? id : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
