package app.chat.realtime;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;

/** 谁在线：至少有一个 WebSocket 连接就算在线。第一版只有一个后端实例，状态在内存里（ADR-0007）。 */
public interface Presence {

    boolean isOnline(UUID userId);

    Set<UUID> onlineAmong(Collection<UUID> userIds);
}
