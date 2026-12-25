package app.chat.call.internal;

import app.chat.call.CallEvents.CallRinging;
import app.chat.call.CallEvents.RingingStopped;
import app.chat.call.internal.CallDtos.ActiveCall;
import app.chat.call.internal.CallDtos.Ended;
import app.chat.call.internal.CallDtos.JoinInfo;
import app.chat.call.internal.CallDtos.Ringing;
import app.chat.call.internal.CallDtos.RingingCall;
import app.chat.call.internal.CallDtos.StopRinging;
import app.chat.call.internal.CallRepository.CallRow;
import app.chat.call.internal.CallRepository.ParticipantRow;
import app.chat.conversation.CallRecords;
import app.chat.conversation.CallRecords.CallRecord;
import app.chat.conversation.ChannelPosting;
import app.chat.conversation.ConversationAccess;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.quiet.QuietStatus;
import app.chat.shared.web.ApiException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 通话的状态：谁在响、谁在里面、什么时候结束（规则见 ADR-0022）。
 *
 * <p>每次改动都在一个事务里，先锁住这次通话的行，同一个通话的请求排队做。WebSocket 事件在事务里交给
 * {@link EventPusher}，提交后才真正推出去。通话只会被结束一次（UPDATE … WHERE ended_at IS NULL），
 * 结束它的那个请求在事务提交后写通话记录；写记录失败不影响通话已经结束。
 */
@Service
public class CallService {

    /** 被叫响铃多久算没接 */
    static final Duration RING_TIMEOUT = Duration.ofSeconds(30);
    /** 开始多久还没有任何人真正连上 LiveKit 就结束 */
    static final Duration NOBODY_JOINED_TIMEOUT = Duration.ofSeconds(60);
    /** 私聊里一方断了线，等他这么久；回不来才结束 */
    static final Duration DROP_GRACE = Duration.ofSeconds(30);
    static final Duration TOKEN_TTL = Duration.ofMinutes(10);
    static final int MAX_PARTICIPANTS = 20;
    /** 有人连上过房间的通话，过了这么久才开始问 LiveKit 房间还有没有人（漏了 webhook 的通话） */
    static final Duration ROOM_CHECK_AFTER = Duration.ofMinutes(2);
    /** 同一个通话最多这么久问一次 */
    static final Duration ROOM_CHECK_EVERY = Duration.ofSeconds(60);
    /** 这么短时间内拿了入场券的人可能还在连 LiveKit，房间空着也不算没人 */
    static final Duration JUST_JOINED = Duration.ofSeconds(30);

    private static final Logger log = LoggerFactory.getLogger(CallService.class);

    private final CallRepository calls;
    private final ConversationAccess access;
    private final ChannelPosting posting;
    private final UserDirectory users;
    private final EventPusher pusher;
    private final ApplicationEventPublisher events;
    private final CallRecords records;
    private final LiveKitTokens tokens;
    private final LiveKitProperties livekit;
    private final LiveKitRooms rooms;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final QuietStatus quiet;
    /** 每个通话上次问 LiveKit 的时间 */
    private final ConcurrentHashMap<UUID, Instant> roomChecks = new ConcurrentHashMap<>();

    CallService(CallRepository calls, ConversationAccess access, ChannelPosting posting, UserDirectory users, EventPusher pusher,
                ApplicationEventPublisher events, CallRecords records, LiveKitTokens tokens, LiveKitProperties livekit,
                LiveKitRooms rooms, TransactionTemplate tx, Clock clock, QuietStatus quiet) {
        this.calls = calls;
        this.access = access;
        this.posting = posting;
        this.users = users;
        this.pusher = pusher;
        this.events = events;
        this.records = records;
        this.tokens = tokens;
        this.livekit = livekit;
        this.rooms = rooms;
        this.tx = tx;
        this.clock = clock;
        this.quiet = quiet;
    }

    // ---- 接口 ----

    /** 发起通话；会话里已经有进行中的通话就加入它。频道里一律是会议，不响铃。 */
    JoinInfo start(UUID conversationId, UUID userId, String requestedKind) {
        requireConfigured();
        var type = access.typeOf(conversationId).orElseThrow(CallService::conversationNotFound);
        requireMember(conversationId, userId, type);
        if ("self".equals(type)) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_call_self", "There's no one else to call here");
        }
        boolean channel = "channel".equals(type);
        if (!channel && !"voice".equals(requestedKind) && !"video".equals(requestedKind)) {
            throw ApiException.invalidField("kind", "invalid", "kind must be voice or video");
        }
        String kind = channel ? "meeting" : requestedKind;
        // 公告模式的频道里只有能发消息的人（负责人）能开会；已经开着的会议谁都能进
        boolean mayStart = !channel || posting.canPost(conversationId, userId);
        // 已有的通话可能是漏了 webhook 的僵尸（人早走光了）：问一次 LiveKit，房间空了就先结束它，再正常发起，对方才会响
        calls.activeId(conversationId).flatMap(calls::find).filter(c -> c.roomJoinedAt() != null)
            .ifPresent(c -> endIfRoomEmpty(c.id()));
        return run(ended -> {
            // 两个人同时发起时只有一个插得进去（唯一索引），另一个加入它；刚好被结束了就再试
            for (int attempt = 0; attempt < 3; attempt++) {
                var id = UUID.randomUUID();
                var now = now();
                if (mayStart && calls.insert(id, conversationId, kind, userId, now)) {
                    return started(calls.find(id).orElseThrow(), userId, channel);
                }
                var existing = calls.activeId(conversationId);
                if (existing.isPresent()) {
                    return joinLocked(existing.get(), userId);
                }
                if (!mayStart) {
                    throw new ApiException(HttpStatus.FORBIDDEN, "announcement_only",
                        "Only team leaders can start a meeting in this channel");
                }
            }
            throw new IllegalStateException("Could not start or join a call");
        });
    }

    JoinInfo join(UUID callId, UUID userId) {
        requireConfigured();
        return run(ended -> joinLocked(callId, userId));
    }

    /** 拒接：只停自己的响铃。私聊里被叫拒绝、小群里谁都不会再接了，通话就结束。 */
    void decline(UUID callId, UUID userId) {
        run(ended -> {
            var call = lockForMember(callId, userId);
            if (call.ended() || !calls.stopRinging(callId, userId, "declined")) {
                return null;
            }
            stopRinging(call, Set.of(userId), "declined");
            endIfNobodyCanAnswer(call, ended);
            return null;
        });
    }

    void leave(UUID callId, UUID userId) {
        run(ended -> {
            var call = lockForMember(callId, userId);
            if (!call.ended() && calls.markLeft(callId, userId, now(), null)) {
                afterLeft(call, userId, ended);
            }
            return null;
        });
    }

    /** 正在打给这个人的电话，新的在前；响铃超时（30 秒）的不算，免打扰里的带 quiet（和 call.ringing 一样） */
    List<RingingCall> ringing(UUID userId) {
        var now = now();
        var list = calls.ringingFor(userId, now.minus(RING_TIMEOUT));
        if (list.isEmpty()) {
            return List.of();
        }
        boolean hushed = quiet.quietAt(Set.of(userId), now).contains(userId);
        return list.stream()
            .map(c -> new RingingCall(c.id(), c.conversationId(), c.kind(), c.startedBy(), hushed))
            .toList();
    }

    /**
     * 会话里进行中的通话。通话和参加者分两次读，中间通话可能刚好被结束：结束和「里面的人都离开」是一起提交的，
     * 所以读到里面没有人就是已经结束了，不能回一个「0 人」的通话。
     */
    Optional<ActiveCall> active(UUID conversationId, UUID userId) {
        var type = access.typeOf(conversationId).orElseThrow(CallService::conversationNotFound);
        requireMember(conversationId, userId, type);
        return calls.activeId(conversationId).flatMap(calls::find).map(this::activeCall)
            .filter(call -> !call.participantIds().isEmpty());
    }

    // ---- LiveKit webhook：重复、乱序、找不到通话都安静地忽略 ----

    /**
     * 有人连上了 LiveKit。同一个人换设备、重连时 identity 不变、sid 是新的（LiveKit 会把旧连接踢掉），
     * 所以按 sid 认连接：已经在里面的人换成新 sid；离开过的人，同一个 sid 的 joined 是迟到的旧消息，新 sid 才算重新进来。
     * sid 为空（不该发生）时退回只按时间判断。
     */
    void participantJoined(UUID callId, UUID userId, String sid, Instant at) {
        run(ended -> {
            var call = calls.lock(callId).orElse(null);
            if (call == null || call.ended()) {
                return null;
            }
            var me = participant(callId, userId).orElse(null);
            if (me == null) {
                return null;
            }
            calls.setRoomJoined(callId, at);
            if ("joined".equals(me.state())) {
                // 被顶掉的、断开了的旧连接迟到的 joined 不算；新连接连上了，断线的人就算回来了
                if (sid == null || (!sid.equals(me.replacedSid()) && !sid.equals(me.sid()))) {
                    calls.setSid(callId, userId, sid);
                }
                return null;
            }
            if ("left".equals(me.state()) && me.leftAt() != null && staleJoin(me, sid, at)) {
                return null;
            }
            enter(call, me, userId, at, sid);
            return null;
        });
    }

    /** 离开过的人又来一个 joined：是不是迟到的旧消息。 */
    private static boolean staleJoin(ParticipantRow me, String sid, Instant at) {
        if (sid != null && me.sid() != null) {
            if (sid.equals(me.sid()) || sid.equals(me.replacedSid())) {
                return true;
            }
            // 新连接：和离开在同一秒（换设备时 LiveKit 先踢旧的、再放新的进来）也算重新进来；webhook 的时间只到秒
            return at.isBefore(me.leftAt().truncatedTo(ChronoUnit.SECONDS));
        }
        return !at.isAfter(me.leftAt());
    }

    /**
     * 有人从 LiveKit 断开。只有现在这个连接断开才算离开：被新设备顶掉的旧连接（replaced_sid）、
     * 不是现在 sid 的旧连接，它们的 left 都不算。
     *
     * <p>私聊里不马上算离开：可能只是网络闪断，LiveKit 重连时先踢旧连接、再放新的进来，两个消息隔几十毫秒。
     * 先记下断线的时间，{@link #DROP_GRACE} 内回来就当没事，回不来由 sweep 结束。自己点挂断走 {@link #leave}，马上结束。
     * 不看 LiveKit 给的断开原因：客户端整条重连前也会说自己「主动离开」，分不出来。
     */
    void participantLeft(UUID callId, UUID userId, String sid, Instant at) {
        run(ended -> {
            var call = calls.lock(callId).orElse(null);
            if (call == null || call.ended()) {
                return null;
            }
            var me = participant(callId, userId).orElse(null);
            if (me == null || !"joined".equals(me.state())) {
                return null;
            }
            boolean direct = direct(call);
            if (sid != null && me.sid() != null && !sid.equals(me.sid())) {
                return null;
            }
            // 换设备（又拿了入场券）、新设备还没连上：不算离开。私聊里照样开始等，新设备一直没连上时通话才会结束
            if (sid != null && sid.equals(me.replacedSid()) && !direct) {
                return null;
            }
            // webhook 的时间只到秒；比这次进来还早的 left 是上一次的，不算
            if (me.joinedAt() != null && at.isBefore(me.joinedAt().truncatedTo(ChronoUnit.SECONDS))) {
                return null;
            }
            if (direct) {
                // 从现在开始等，不从事件里的时间：后端重启过的话消息可能来得很晚。重复的 left 不重新算
                if (me.droppedAt() == null) {
                    calls.markDropped(callId, userId, now(), sid);
                }
                return null;
            }
            if (calls.markLeft(callId, userId, at.isBefore(me.joinedAt()) ? me.joinedAt() : at, sid)) {
                afterLeft(call, userId, ended);
            }
            return null;
        });
    }

    /**
     * LiveKit 说房间关了（最后一个人走了一会儿以后）：还没结束的通话就此结束。
     * 私聊两边都断了线、还在等的不算：他们回来时房间会重新开，等够时间由 sweep 结束。
     */
    void roomFinished(UUID callId) {
        run(ended -> {
            var call = calls.lock(callId).orElse(null);
            if (call != null && !call.ended() && !waitingForSomeone(callId)) {
                end(call, emptyRoomReason(call), "cancelled", ended);
            }
            return null;
        });
    }

    // ---- 后台清理 ----

    /**
     * 每 5 秒：响铃超过 30 秒的人记为未接、停止响铃；私聊里断线超过 30 秒没回来的，通话结束；开始 60 秒还没有任何人真正连上 LiveKit 的通话结束；
     * 有人连上过、已经 2 分钟以上的通话每分钟问一次 LiveKit，房间不在了或空了就结束（漏了 webhook，比如部署时后端在重启）。
     * 每个通话一个事务，一个出错不影响别的。
     */
    @Scheduled(fixedDelay = 5000)
    public void sweep() {
        var now = now();
        for (var id : calls.ringingSince(now.minus(RING_TIMEOUT))) {
            safely(id, () -> run(ended -> {
                timeOutRinging(id, ended);
                return null;
            }));
        }
        for (var id : calls.droppedBefore(now.minus(DROP_GRACE))) {
            safely(id, () -> giveUpWaiting(id));
        }
        for (var id : calls.nobodyJoinedSince(now.minus(NOBODY_JOINED_TIMEOUT))) {
            safely(id, () -> run(ended -> {
                endAbandoned(id, ended);
                return null;
            }));
        }
        var joined = calls.roomJoinedBefore(now.minus(ROOM_CHECK_AFTER));
        roomChecks.keySet().retainAll(Set.copyOf(joined));
        for (var id : joined) {
            var last = roomChecks.get(id);
            if (last != null && now.isBefore(last.plus(ROOM_CHECK_EVERY))) {
                continue;
            }
            roomChecks.put(id, now);
            safely(id, () -> endIfRoomEmpty(id));
        }
    }

    /**
     * 问 LiveKit 这个通话的房间里还有没有人；房间不在了或空了就按正常规则结束（只结束一次，记录只写一次）。
     * 没配 LiveKit、连不上时不知道，什么都不做。刚拿了入场券、可能还在连的人在时也不结束。
     */
    private void endIfRoomEmpty(UUID callId) {
        var checkedAt = now();
        var count = rooms.participantCount(callId.toString());
        if (count.isEmpty() || count.getAsInt() > 0) {
            return;
        }
        run(ended -> {
            var call = calls.lock(callId).orElse(null);
            if (call == null || call.ended() || waitingForSomeone(callId)) {
                return null;
            }
            boolean justJoined = calls.participants(callId).stream().anyMatch(p -> "joined".equals(p.state())
                && p.joinedAt() != null && p.joinedAt().isAfter(checkedAt.minus(JUST_JOINED)));
            if (!justJoined) {
                end(call, emptyRoomReason(call), "timeout", ended);
            }
            return null;
        });
    }

    /**
     * 断线的人等够时间了：没回来就算他离开，通话按规则结束。结束前先问一次 LiveKit：后端重启时会漏掉他回来的
     * webhook，人其实已经在里面了就接着通话。问不到时照样结束，不留另一个人对着空房间。
     */
    private void giveUpWaiting(UUID callId) {
        var cutoff = now().minus(DROP_GRACE);
        var connected = rooms.connected(callId.toString()).orElse(Map.of());
        run(ended -> {
            var call = calls.lock(callId).orElse(null);
            if (call == null || call.ended()) {
                return null;
            }
            for (var p : calls.participants(callId)) {
                // 问 LiveKit 的时候他回来了、又断了：时间是新的，接着等
                if (!p.waitedFor() || p.droppedAt().isAfter(cutoff)) {
                    continue;
                }
                var sid = connected.get(p.userId().toString());
                if (sid != null) {
                    calls.setSid(callId, p.userId(), sid.isBlank() ? null : sid);
                } else if (calls.markLeft(callId, p.userId(), p.droppedAt(), null)) {
                    afterLeft(call, p.userId(), ended);
                    return null;
                }
            }
            return null;
        });
    }

    private boolean waitingForSomeone(UUID callId) {
        return calls.participants(callId).stream().anyMatch(ParticipantRow::waitedFor);
    }

    private void timeOutRinging(UUID callId, List<CallRecord> ended) {
        var call = calls.lock(callId).orElse(null);
        if (call == null || call.ended() || call.startedAt().isAfter(now().minus(RING_TIMEOUT))) {
            return;
        }
        var timedOut = new LinkedHashSet<UUID>();
        for (var p : calls.participants(callId)) {
            if ("ringing".equals(p.state()) && calls.stopRinging(callId, p.userId(), "missed")) {
                timedOut.add(p.userId());
            }
        }
        stopRinging(call, timedOut, "timeout");
        endIfNobodyCanAnswer(call, ended);
    }

    private void endAbandoned(UUID callId, List<CallRecord> ended) {
        var call = calls.lock(callId).orElse(null);
        if (call == null || call.ended() || call.roomJoinedAt() != null
            || call.startedAt().isAfter(now().minus(NOBODY_JOINED_TIMEOUT))) {
            return;
        }
        boolean someoneMissed = calls.participants(callId).stream()
            .anyMatch(p -> "ringing".equals(p.state()) || "missed".equals(p.state()));
        String reason = call.meeting() || call.answeredAt() != null ? "completed"
            : someoneMissed ? "missed" : "cancelled";
        end(call, reason, "timeout", ended);
    }

    // ---- 状态规则 ----

    private JoinInfo started(CallRow call, UUID userId, boolean channel) {
        calls.markJoined(call.id(), userId, call.startedAt(), null);
        if (!channel) {
            var others = access.memberIds(call.conversationId()).stream().filter(id -> !id.equals(userId)).toList();
            // 停用的账号不响
            var callees = new LinkedHashSet<>(others);
            callees.retainAll(users.activeAmong(others));
            callees.forEach(id -> calls.addRinging(call.id(), id));
            if (!callees.isEmpty()) {
                var caller = users.find(userId);
                events.publishEvent(new CallRinging(call.id(), call.conversationId(), call.kind(), userId,
                    caller.map(UserSummary::displayName).orElse(""), caller.map(UserSummary::avatarUrl).orElse(null),
                    Set.copyOf(callees)));
                // 免打扰（或专注时间）里的人：来电窗口照样弹，不响铃
                var quietOnes = quiet.quietAt(callees, now());
                var loud = callees.stream().filter(id -> !quietOnes.contains(id)).toList();
                var hushed = callees.stream().filter(quietOnes::contains).toList();
                if (!loud.isEmpty()) {
                    pusher.push(loud, RealtimeEvent.of("call.ringing", call.conversationId(), null,
                        new Ringing(call.id(), call.kind(), userId, false)));
                }
                if (!hushed.isEmpty()) {
                    pusher.push(hushed, RealtimeEvent.of("call.ringing", call.conversationId(), null,
                        new Ringing(call.id(), call.kind(), userId, true)));
                }
            }
        }
        pushUpdated(call);
        return joinInfo(call, userId);
    }

    private JoinInfo joinLocked(UUID callId, UUID userId) {
        var call = lockForMember(callId, userId);
        if (call.ended()) {
            throw new ApiException(HttpStatus.GONE, "call_ended", "This call has ended");
        }
        var parts = calls.participants(callId);
        var me = parts.stream().filter(p -> p.userId().equals(userId)).findFirst().orElse(null);
        if (me == null || !"joined".equals(me.state())) {
            long inside = parts.stream().filter(p -> "joined".equals(p.state())).count();
            if (inside >= MAX_PARTICIPANTS) {
                throw new ApiException(HttpStatus.CONFLICT, "call_full", "This call already has 20 people");
            }
            enter(call, me, userId, now(), null);
        } else {
            // 已经在里面又来要入场券：多半是换了设备，现在的连接马上会被新设备顶掉，它的 left 不算离开
            calls.markReplacing(callId, userId);
            // 断线的人自己来要新入场券：马上就要连了，重新等一轮
            if (me.droppedAt() != null) {
                calls.markDropped(callId, userId, now(), null);
            }
        }
        return joinInfo(call, userId);
    }

    /** 进入通话：第一个非主叫进来时算接通；他别的设备停止响铃。 */
    private void enter(CallRow call, ParticipantRow before, UUID userId, Instant at, String sid) {
        calls.markJoined(call.id(), userId, at, sid);
        if (!userId.equals(call.startedBy())) {
            calls.setAnswered(call.id(), at);
        }
        if (before != null && "ringing".equals(before.state())) {
            stopRinging(call, Set.of(userId), "elsewhere");
        }
        pushUpdated(call);
    }

    /**
     * 有人离开以后：主叫在没人接之前走了 → 取消；私聊接通后任何一方走了 → 结束（不留另一个人对着空房间；断线的先等过了才到这里）；
     * 房间里没人了 → 结束；否则告诉大家谁还在。换设备时旧连接的 left 到不了这里（见 participantLeft）。
     */
    private void afterLeft(CallRow call, UUID userId, List<CallRecord> ended) {
        boolean unanswered = !call.meeting() && call.answeredAt() == null;
        if (unanswered && userId.equals(call.startedBy())) {
            end(call, "cancelled", "cancelled", ended);
            return;
        }
        if (call.answeredAt() != null && direct(call)) {
            end(call, "completed", "cancelled", ended);
            return;
        }
        boolean empty = calls.participants(call.id()).stream().noneMatch(p -> "joined".equals(p.state()));
        if (empty) {
            end(call, emptyRoomReason(call), "cancelled", ended);
        } else {
            pushUpdated(call);
        }
    }

    /** 私聊、小群还没人接通，又没有人在响了（都拒了或都没接）：结束。 */
    private void endIfNobodyCanAnswer(CallRow call, List<CallRecord> ended) {
        if (call.meeting() || call.answeredAt() != null) {
            return;
        }
        var parts = calls.participants(call.id());
        if (parts.stream().anyMatch(p -> "ringing".equals(p.state()))) {
            return;
        }
        boolean someoneMissed = parts.stream().anyMatch(p -> "missed".equals(p.state()));
        end(call, someoneMissed ? "missed" : "declined", "cancelled", ended);
    }

    private static String emptyRoomReason(CallRow call) {
        return call.meeting() || call.answeredAt() != null ? "completed" : "cancelled";
    }

    /**
     * 结束通话：还在响的停止响铃（记为未接），还在里面的记为离开，告诉所有成员，然后排上一条通话记录
     * （事务提交后写）。已经被别的请求结束了就什么都不做。
     */
    private void end(CallRow locked, String reason, String stopReason, List<CallRecord> ended) {
        var now = now();
        if (!calls.end(locked.id(), now, reason)) {
            return;
        }
        var call = calls.find(locked.id()).orElseThrow();
        var parts = calls.participants(call.id());
        var stillRinging = new LinkedHashSet<UUID>();
        for (var p : parts) {
            if ("ringing".equals(p.state()) && calls.stopRinging(call.id(), p.userId(), "missed")) {
                stillRinging.add(p.userId());
            } else if ("joined".equals(p.state())) {
                calls.markLeft(call.id(), p.userId(), now, null);
            }
        }
        stopRinging(call, stillRinging, stopReason);
        pusher.push(access.memberIds(call.conversationId()), RealtimeEvent.of("call.ended", call.conversationId(), null,
            new Ended(call.id())));

        boolean answered = call.answeredAt() != null;
        Set<UUID> missed = answered || call.meeting() ? Set.of() : parts.stream()
            .filter(p -> !p.userId().equals(call.startedBy()) && p.joinedAt() == null && !"declined".equals(p.state()))
            .map(ParticipantRow::userId).collect(Collectors.toUnmodifiableSet());
        Instant from = call.meeting() ? call.startedAt() : call.answeredAt();
        int duration = from == null ? 0 : (int) Math.max(0, Duration.between(from, now).toSeconds());
        int participantCount = (int) parts.stream().filter(p -> p.joinedAt() != null).count();
        ended.add(new CallRecord(call.conversationId(), call.id(), call.startedBy(), call.kind(), answered, reason,
            duration, participantCount, missed));
    }

    private void stopRinging(CallRow call, Set<UUID> userIds, String reason) {
        if (userIds.isEmpty()) {
            return;
        }
        pusher.push(userIds, RealtimeEvent.of("call.stopRinging", call.conversationId(), null,
            new StopRinging(call.id(), reason)));
        events.publishEvent(new RingingStopped(call.id(), call.conversationId(), Set.copyOf(userIds)));
    }

    private void pushUpdated(CallRow call) {
        pusher.push(access.memberIds(call.conversationId()), RealtimeEvent.of("call.updated", call.conversationId(),
            null, activeCall(call)));
    }

    private ActiveCall activeCall(CallRow call) {
        var inside = calls.participants(call.id()).stream().filter(p -> "joined".equals(p.state()))
            .map(ParticipantRow::userId).toList();
        return new ActiveCall(call.id(), call.conversationId(), call.kind(), call.startedBy(), call.startedAt(), inside);
    }

    private JoinInfo joinInfo(CallRow call, UUID userId) {
        var name = users.find(userId).map(UserSummary::displayName).orElse("");
        return new JoinInfo(call.id(), call.conversationId(), call.kind(), direct(call), livekit.url(),
            tokens.joinToken(call.id().toString(), userId, name, TOKEN_TTL));
    }

    // ---- 小工具 ----

    /** 私聊的通话（只有两个人） */
    private boolean direct(CallRow call) {
        return "dm".equals(access.typeOf(call.conversationId()).orElse(""));
    }

    /** 服务器还没配 LiveKit：在改任何状态之前就回 503，不要走到签入场券那一步才 500 */
    private void requireConfigured() {
        if (!livekit.configured()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "calls_unavailable",
                "Calls are not available on this server");
        }
    }

    /** 在事务里改；事务提交后再写这次结束的通话的记录。写记录失败只记日志（不带内容），通话照样算结束。 */
    private <T> T run(Function<List<CallRecord>, T> work) {
        var ended = new ArrayList<CallRecord>();
        T result = tx.execute(status -> work.apply(ended));
        for (var record : ended) {
            try {
                records.record(record);
            } catch (RuntimeException e) {
                log.warn("Call record not written for call {}: {}", record.callId(), e.getClass().getSimpleName());
            }
        }
        return result;
    }

    private void safely(UUID callId, Runnable work) {
        try {
            work.run();
        } catch (RuntimeException e) {
            log.warn("Call sweep failed for call {}: {}", callId, e.getClass().getSimpleName());
        }
    }

    private CallRow lockForMember(UUID callId, UUID userId) {
        var call = calls.lock(callId).orElseThrow(CallService::callNotFound);
        requireMember(call.conversationId(), userId, access.typeOf(call.conversationId()).orElse(""));
        return call;
    }

    private Optional<ParticipantRow> participant(UUID callId, UUID userId) {
        return calls.participants(callId).stream().filter(p -> p.userId().equals(userId)).findFirst();
    }

    /** 不是成员一律 404；频道所在团队的成员只是没进这个频道，403（ADR-0010）。 */
    private void requireMember(UUID conversationId, UUID userId, String type) {
        if (access.isMember(conversationId, userId)) {
            return;
        }
        if ("channel".equals(type) && access.isTeamMember(conversationId, userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not_member", "You are not in this conversation");
        }
        throw conversationNotFound();
    }

    /** 存的时间只到微秒（和数据库一样），读回来再算时长不会差一点。 */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    private static ApiException conversationNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "conversation_not_found", "Conversation not found");
    }

    private static ApiException callNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "call_not_found", "Call not found");
    }
}
