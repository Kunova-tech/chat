package app.chat.support;

import app.chat.call.internal.LiveKitRooms;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 假的 LiveKit 房间查询：测试里设定某个房间有几个人，或者 LiveKit 连不上。
 * 没设定过的房间回答「不知道」，所以别的测试里的通话不会因为问房间被结束。
 */
public class FakeLiveKitRooms implements LiveKitRooms {

    private final Map<String, Integer> counts = new ConcurrentHashMap<>();
    private final Map<String, Map<String, String>> connected = new ConcurrentHashMap<>();
    private final AtomicInteger asked = new AtomicInteger();
    private volatile boolean unreachable;

    @Override
    public OptionalInt participantCount(String room) {
        asked.incrementAndGet();
        if (unreachable) {
            return OptionalInt.empty();
        }
        var count = counts.get(room);
        return count == null ? OptionalInt.empty() : OptionalInt.of(count);
    }

    @Override
    public Optional<Map<String, String>> connected(String room) {
        asked.incrementAndGet();
        return unreachable ? Optional.empty() : Optional.ofNullable(connected.get(room));
    }

    /** 房间里现在连着谁：用户 id → sid */
    public void setConnected(String room, Map<String, String> people) {
        connected.put(room, people);
    }

    public void set(String room, int participants) {
        counts.put(room, participants);
    }

    public void unreachable(boolean value) {
        unreachable = value;
    }

    public int asked() {
        return asked.get();
    }

    public void reset() {
        counts.clear();
        connected.clear();
        unreachable = false;
        asked.set(0);
    }
}
