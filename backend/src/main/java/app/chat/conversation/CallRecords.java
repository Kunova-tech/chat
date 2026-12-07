package app.chat.conversation;

import java.util.Set;
import java.util.UUID;

/** 通话结束后，通话模块通过它在会话里放一条通话记录消息。 */
public interface CallRecords {

    /**
     * 放一条通话记录（以主叫的名义发出，不带正文）。返回消息 id。
     *
     * @param kind          voice / video / meeting
     * @param endReason     completed / missed / declined / cancelled
     * @param missedUserIds 这条记录对谁算未读、给谁发「未接来电」提醒；已接通的通话传空集合，谁都不算未读
     */
    UUID record(CallRecord record);

    record CallRecord(UUID conversationId, UUID callId, UUID callerId, String kind, boolean answered,
                      String endReason, int durationSeconds, int participantCount, Set<UUID> missedUserIds) {
    }
}
