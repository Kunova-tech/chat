package app.chat.file.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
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
    private final OfficeServer server;

    OfficeEditing(AttachmentVersions versions, DriveVersions driveVersions, AttachmentService service, AttachmentRepository attachments,
                  UserDirectory directory, OfficeProperties props, OfficeTokens tokens, OfficeServer server) {
        this.versions = versions;
        this.driveVersions = driveVersions;
        this.service = service;
        this.attachments = attachments;
        this.directory = directory;
        this.props = props;
        this.tokens = tokens;
        this.server = server;
    }

    Editor open(UUID attachmentId, UUID userId, EditorRequest request) {
        var row = versions.changeable(attachmentId, userId);
        return editor(false, row.id(), row.version(), row.fileName(), row.size(), userId, request, null);
    }

    /** 「文件」页里的（个人网盘、分享给我的、频道文件库）：看得到就能打开，不能改的只能看 */
    Editor openDrive(UUID itemId, UUID userId, EditorRequest request) {
        var open = driveVersions.openable(userId, itemId);
        var row = open.row();
        return editor(true, row.id(), row.version(), row.name(), row.size(), userId, request, open.locked());
    }

    private Editor editor(boolean drive, UUID id, int version, String name, long size, UUID userId,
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
        var link = tokens.sign(Map.of("use", drive ? "drive" : "file", "id", id.toString(), "version", version,
            "exp", Instant.now().plus(FILE_LINK).getEpochSecond()));
        var config = new java.util.LinkedHashMap<String, Object>();
        config.put("type", request.mobile() ? "mobile" : "desktop");
        config.put("documentType", AttachmentVersions.EDITABLE.get(extension));
        config.put("width", "100%");
        config.put("height", "100%");
        config.put("document", Map.of(
            "fileType", extension,
            "key", key(drive, id, version),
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

    /** 同一版打开的人在同一场里一起改 */
    static String key(boolean drive, UUID id, int version) {
        return (drive ? DRIVE : "") + id + "_" + version;
    }

    private static Map<String, Object> customization(boolean dark) {
        var look = new java.util.HashMap<String, Object>(Map.of("autosave", true, "forcesave", false, "compactHeader", true,
            "hideRightMenu", true, "feedback", false, "help", false, "suggestFeature", false, "features", Map.of("featuresTips", false),
            "uiTheme", dark ? "theme-dark" : "theme-light"));
        // 点标志本来会去编辑器项目的网站，网址留空就不去了；标志照样显示
        look.put("logo", Map.of("url", ""));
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
            server.fetch(body.path("url").asString(""), copy);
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
