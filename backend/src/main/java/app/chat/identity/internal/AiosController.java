package app.chat.identity.internal;

import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * 管理后台「部门」页看 AIOS 用的接口（ADR-0042）：都只管自己公司连着的那一个集团或公司，没有哪里能填别的编号。
 * 连上、断开在「所有公司」（PlatformController），只有超级管理员能做。没连着：409 aios_not_linked。
 */
@RestController
class AiosController {

    record Match(@NotNull UUID departmentId, @NotBlank @Size(max = 64) String aiosId) {
    }

    /** matches 里没写的部门是「只在 chat」。一个 AIOS 部门只能对一个：写重了 400 aios_match_twice。 */
    record MatchRequest(@NotNull @Size(max = 1000) List<@NotNull @Valid Match> matches) {
    }

    private final AiosLinks links;

    AiosController(AiosLinks links) {
        this.links = links;
    }

    @GetMapping("/api/admin/aios")
    AiosLinks.State state(@AuthenticationPrincipal CurrentUser user) {
        return links.state(user.id());
    }

    @GetMapping("/api/admin/aios/departments")
    AiosLinks.OwnCatalog departments(@AuthenticationPrincipal CurrentUser user) {
        return links.catalog(user.id());
    }

    @PutMapping("/api/admin/aios")
    AiosLinks.State match(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody MatchRequest body) {
        var matches = new HashMap<UUID, String>();
        body.matches().forEach(m -> matches.put(m.departmentId(), m.aiosId()));
        if (matches.size() < body.matches().size() || new HashSet<>(matches.values()).size() < matches.size()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "aios_match_twice", "A department can only be matched once");
        }
        return links.match(user.id(), matches);
    }
}
