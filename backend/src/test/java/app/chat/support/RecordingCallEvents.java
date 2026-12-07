package app.chat.support;

import app.chat.call.CallEvents.CallRinging;
import app.chat.call.CallEvents.RingingStopped;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.springframework.context.event.EventListener;

/** 记下通话模块发出的对外事件（响铃、停止响铃），测试按 callId 查。 */
public class RecordingCallEvents {

    private final List<Object> events = new CopyOnWriteArrayList<>();

    @EventListener
    public void on(CallRinging event) {
        events.add(event);
    }

    @EventListener
    public void on(RingingStopped event) {
        events.add(event);
    }

    public List<CallRinging> ringing(String callId) {
        var id = UUID.fromString(callId);
        return events.stream().filter(CallRinging.class::isInstance).map(CallRinging.class::cast)
            .filter(e -> e.callId().equals(id)).toList();
    }

    public List<RingingStopped> stopped(String callId) {
        var id = UUID.fromString(callId);
        return events.stream().filter(RingingStopped.class::isInstance).map(RingingStopped.class::cast)
            .filter(e -> e.callId().equals(id)).toList();
    }
}
