package app.chat.call.internal;

import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;

/**
 * 问 LiveKit 某个房间里现在有几个人、是谁。用来发现「最后几个人走的时候后端正好在重启、漏了 webhook」的通话（ADR-0022）。
 * 测试里换成假的。
 */
public interface LiveKitRooms {

    /**
     * 房间里的人数；房间已经不在了算 0。没配 LiveKit、连不上、回答看不懂时返回空（不知道），
     * 这时不能据此结束通话。
     */
    OptionalInt participantCount(String room);

    /**
     * 现在真正连着的人：identity（用户 id）→ 这个连接的 sid；房间已经不在了是空的。正在连、还没连好的不算。
     * 没配 LiveKit、连不上、回答看不懂时返回空（不知道）。
     */
    Optional<Map<String, String>> connected(String room);
}
