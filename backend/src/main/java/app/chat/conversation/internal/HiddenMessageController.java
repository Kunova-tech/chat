package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.ClearRequest;
import app.chat.conversation.internal.ConversationDtos.Cleared;
import app.chat.conversation.internal.ConversationDtos.HideRequest;
import app.chat.shared.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 只对自己删除：删几条消息、清空聊天记录（{@link HiddenMessageService}） */
@RestController
class HiddenMessageController {

    private final HiddenMessageService hidden;

    HiddenMessageController(HiddenMessageService hidden) {
        this.hidden = hidden;
    }

    @PostMapping("/api/messages/hide")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void hide(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody HideRequest body) {
        hidden.hide(user.id(), body.messageIds());
    }

    @PostMapping("/api/conversations/{conversationId}/clear")
    Cleared clear(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                  @Valid @RequestBody ClearRequest body) {
        return hidden.clear(conversationId, user.id(), body.upToSeq());
    }
}
