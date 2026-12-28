package app.chat.activity.internal;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 动态接口和 WebSocket 事件的形状（docs/api/openapi.yaml、docs/events.md）。 */
final class ActivityDtos {

    private ActivityDtos() {
    }

    record Person(UUID id, String displayName, String avatarUrl) {
    }

    /** name 私聊为 null，小群可能为 null；teamId 只有频道有。 */
    record ConversationRef(UUID id, String type, String name, UUID teamId) {
    }

    /**
     * preview 是消息开头（撤回了为空）；attachmentCount 只有附件没有字的消息才要看；voiceMs 是语音的时长，不是语音为 null；roundMs 是圆形视频消息的时长，不是为 null。
     * sticker 为 true 是贴纸消息，preview 是贴纸配的 emoji（可能为空）。
     */
    record MessageRef(UUID id, long seq, String preview, boolean deleted, int attachmentCount, Integer voiceMs,
                      Integer roundMs, boolean sticker) {
    }

    record EventRef(UUID id, String title, Instant startsAt, boolean allDay) {
    }

    record TeamRef(UUID id, String name) {
    }

    /** 网盘里分享给我的一项，或者评论里提到我的那个文件：名字、是不是文件夹 */
    record FileRef(UUID id, String name, boolean folder) {
    }

    /** 发布的一版更新内容：版本号、第一条的标题（titleEn 没写是 null）、一共几条 */
    record ReleaseRef(UUID id, String version, String title, String titleEn, int count) {
    }

    /** kind：mention / reply / reaction / calendar_invite / team_added / file_shared / file_comment / release；不适用的字段为 null。 */
    record ActivityView(UUID id, String kind, Instant createdAt, boolean read, Person actor,
                        ConversationRef conversation, MessageRef message, String emoji, EventRef event, TeamRef team,
                        FileRef file, ReleaseRef release) {
    }

    record ActivityPage(List<ActivityView> items, String nextCursor) {
    }

    record UnreadCount(long count) {
    }

    /** activity.read 的 data：ids 或 all 二选一。 */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record ReadChanged(List<UUID> ids, Boolean all, long unreadCount) {
    }

    /** activity.removed 的 data：自己只对自己删掉了消息、清空了聊天记录，这几条动态跟着没了 */
    record Removed(List<UUID> ids, long unreadCount) {
    }
}
