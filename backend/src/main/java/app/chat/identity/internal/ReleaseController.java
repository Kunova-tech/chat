package app.chat.identity.internal;

import app.chat.identity.internal.ReleaseDtos.Board;
import app.chat.identity.internal.ReleaseDtos.PublishRequest;
import app.chat.identity.internal.ReleaseDtos.Release;
import app.chat.identity.internal.ReleaseDtos.SaveRequest;
import app.chat.shared.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 更新内容：登录了的人都能看发布过的、标自己读了；写和发布在 /api/platform 下面，只有超级管理员（PlatformGate 先挡）。 */
@RestController
class ReleaseController {

    private final ReleaseService releases;

    ReleaseController(ReleaseService releases) {
        this.releases = releases;
    }

    @GetMapping("/api/releases")
    List<Release> published(@AuthenticationPrincipal CurrentUser user) {
        return releases.published(user.id());
    }

    @PostMapping("/api/releases/{id}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void read(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        releases.markRead(user.id(), idOf(id));
    }

    @PostMapping("/api/releases/read-all")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void readAll(@AuthenticationPrincipal CurrentUser user) {
        releases.markAllRead(user.id());
    }

    @GetMapping("/api/platform/releases")
    Board board(@AuthenticationPrincipal CurrentUser user) {
        return releases.board(user.id());
    }

    @PutMapping("/api/platform/releases/draft")
    Board saveDraft(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody SaveRequest body) {
        return releases.saveDraft(user.id(), body);
    }

    @PostMapping("/api/platform/releases")
    @ResponseStatus(HttpStatus.CREATED)
    Release publish(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody PublishRequest body) {
        return releases.publish(user.id(), body);
    }

    /** 改发布过的字，版本号不变，不再提醒大家。 */
    @PutMapping("/api/platform/releases/{id}")
    Release edit(@AuthenticationPrincipal CurrentUser user, @PathVariable String id, @Valid @RequestBody SaveRequest body) {
        return releases.edit(user.id(), idOf(id), body);
    }

    @DeleteMapping("/api/platform/releases/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        releases.delete(user.id(), idOf(id));
    }

    private static UUID idOf(String id) {
        try {
            return UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw ReleaseService.notFound();
        }
    }
}
