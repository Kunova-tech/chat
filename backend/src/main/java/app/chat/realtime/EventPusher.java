package app.chat.realtime;

import java.util.Collection;
import java.util.UUID;

/**
 * 把事件推给某些用户的所有在线设备。
 * 在事务里调用时，等事务提交后才真正推送（先写库、再推送）；事务回滚就不推。
 */
public interface EventPusher {

    void push(Collection<UUID> userIds, RealtimeEvent event);
}
