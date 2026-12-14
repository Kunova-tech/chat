package app.chat.call.internal;

import app.chat.call.internal.CallDtos.ActiveCall;
import app.chat.call.internal.CallDtos.JoinInfo;
import app.chat.call.internal.CallDtos.RingingCall;
import app.chat.call.internal.CallDtos.StartRequest;
import app.chat.shared.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 发起、加入、拒接、离开通话，查会话里进行中的通话。 */
@RestController
class CallController {

    private final CallService calls;

    CallController(CallService calls) {
        this.calls = calls;
    }

    @PostMapping("/api/conversations/{conversationId}/calls")
    JoinInfo start(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                   @RequestBody(required = false) StartRequest body) {
        return calls.start(conversationId, user.id(), body == null ? null : body.kind());
    }

    @GetMapping("/api/conversations/{conversationId}/calls/active")
    ResponseEntity<ActiveCall> active(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        return calls.active(conversationId, user.id()).map(ResponseEntity::ok)
            .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /** 正在打给我的电话：页面刚打开（点了来电通知进来）、断线重连后补上漏了的 call.ringing */
    @GetMapping("/api/calls/ringing")
    List<RingingCall> ringing(@AuthenticationPrincipal CurrentUser user) {
        return calls.ringing(user.id());
    }

    @PostMapping("/api/calls/{callId}/join")
    JoinInfo join(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID callId) {
        return calls.join(callId, user.id());
    }

    @PostMapping("/api/calls/{callId}/decline")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void decline(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID callId) {
        calls.decline(callId, user.id());
    }

    @PostMapping("/api/calls/{callId}/leave")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void leave(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID callId) {
        calls.leave(callId, user.id());
    }
}
