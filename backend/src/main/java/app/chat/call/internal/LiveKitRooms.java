package app.chat.call.internal;

import java.util.OptionalInt;

/**
 * 问 LiveKit 某个房间里现在有几个人。用来发现「最后几个人走的时候后端正好在重启、漏了 webhook」的通话（ADR-0022）。
 * 测试里换成假的。
 */
public interface LiveKitRooms {

    /**
     * 房间里的人数；房间已经不在了算 0。没配 LiveKit、连不上、回答看不懂时返回空（不知道），
     * 这时不能据此结束通话。
     */
    OptionalInt participantCount(String room);
}
