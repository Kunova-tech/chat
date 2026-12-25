package app.chat.call.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import app.chat.call.internal.CallRepository.CallRow;
import app.chat.call.internal.CallRepository.ParticipantRow;
import app.chat.conversation.ConversationAccess;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 查进行中的通话时，通话正好在两次读之间被结束 */
class CallActiveTests {

    private static final Instant STARTED = Instant.parse("2026-12-25T13:30:00Z");

    private final UUID conversation = UUID.randomUUID();
    private final UUID call = UUID.randomUUID();
    private final UUID caller = UUID.randomUUID();
    private final UUID callee = UUID.randomUUID();
    private final CallRepository calls = mock(CallRepository.class);
    private final ConversationAccess access = mock(ConversationAccess.class);
    private final CallService service = new CallService(calls, access, null, null, null, null, null, null, null, null,
        null, Clock.systemUTC(), null);

    /** 读通话时还没结束，读参加者时是 state */
    private void readsParticipantsAs(String state) {
        when(access.typeOf(conversation)).thenReturn(Optional.of("dm"));
        when(access.isMember(conversation, caller)).thenReturn(true);
        when(calls.activeId(conversation)).thenReturn(Optional.of(call));
        when(calls.find(call)).thenReturn(Optional.of(
            new CallRow(call, conversation, "voice", caller, STARTED, STARTED, null, null, STARTED)));
        // 只造用得到的两项，参加者表加列时这里不用跟着改
        var participants = List.of(participant(caller, state), participant(callee, state));
        when(calls.participants(call)).thenReturn(participants);
    }

    private static ParticipantRow participant(UUID userId, String state) {
        var row = mock(ParticipantRow.class);
        when(row.userId()).thenReturn(userId);
        when(row.state()).thenReturn(state);
        return row;
    }

    @Test
    void callEndedBetweenTheTwoReadsIsNotActive() {
        readsParticipantsAs("left");
        assertThat(service.active(conversation, caller)).isEmpty();
    }

    @Test
    void callWithPeopleInsideIsActive() {
        readsParticipantsAs("joined");
        assertThat(service.active(conversation, caller)).hasValueSatisfying(
            active -> assertThat(active.participantIds()).containsExactly(caller, callee));
    }
}
