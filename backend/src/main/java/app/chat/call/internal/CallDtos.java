package app.chat.call.internal;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 通话接口和 call.* 推送事件里的数据，字段见 docs/api/openapi.yaml 和 docs/events.md。 */
final class CallDtos {

    private CallDtos() {
    }

    /** 发起通话：voice / video。频道里不看它，一律是会议（meeting）。 */
    record StartRequest(String kind) {
    }

    /** 进房间要的东西：LiveKit 地址和 10 分钟有效的入场券。direct：私聊的通话，对方断线时画面上写「正在重连」。 */
    record JoinInfo(UUID callId, UUID conversationId, String kind, boolean direct, String livekitUrl, String token) {
    }

    /** 进行中的通话；participantIds 是现在在里面的人。 */
    record ActiveCall(UUID callId, UUID conversationId, String kind, UUID startedBy, Instant startedAt,
                      List<UUID> participantIds) {
    }

    /** call.ringing 的 data；quiet：被叫在免打扰（或专注时间）里，来电窗口照样弹，不响铃 */
    record Ringing(UUID callId, String kind, UUID callerId, boolean quiet) {
    }

    /** GET /api/calls/ringing：正在打给我的电话（页面刚打开、断线重连时补上漏了的 call.ringing） */
    record RingingCall(UUID callId, UUID conversationId, String kind, UUID callerId, boolean quiet) {
    }

    /** call.stopRinging 的 data；reason：answered / declined / timeout / cancelled / elsewhere */
    record StopRinging(UUID callId, String reason) {
    }

    /** call.ended 的 data */
    record Ended(UUID callId) {
    }
}
