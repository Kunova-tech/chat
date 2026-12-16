package app.chat.activity.internal;

import app.chat.activity.internal.ActivityDtos.ActivityPage;
import app.chat.activity.internal.ActivityDtos.UnreadCount;
import app.chat.shared.security.CurrentUser;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 动态：列表（一页 30 条）、未读数、标已读。 */
@RestController
class ActivityController {

    private final ActivityService activity;

    ActivityController(ActivityService activity) {
        this.activity = activity;
    }

    @GetMapping("/api/activity")
    ActivityPage list(@AuthenticationPrincipal CurrentUser user, @RequestParam(required = false) String before,
                      @RequestParam(defaultValue = "all") String filter) {
        return activity.list(user.id(), filter, before);
    }

    @GetMapping("/api/activity/unread-count")
    UnreadCount unreadCount(@AuthenticationPrincipal CurrentUser user) {
        return new UnreadCount(activity.unreadCount(user.id()));
    }

    @PostMapping("/api/activity/{id}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void read(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        activity.markRead(user.id(), id);
    }

    /** 在看这个会话：里面的「回应」算已读（@ 和回复照旧按聊天里读到的位置自动已读） */
    @PostMapping("/api/activity/conversations/{conversationId}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void readConversation(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        activity.conversationViewed(user.id(), conversationId);
    }

    @PostMapping("/api/activity/read-all")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void readAll(@AuthenticationPrincipal CurrentUser user) {
        activity.markAllRead(user.id());
    }
}
