package app.chat.identity.internal;

import app.chat.identity.ReleaseEvents;
import app.chat.identity.ReleaseLookup;
import app.chat.identity.internal.ReleaseDtos.Board;
import app.chat.identity.internal.ReleaseDtos.Item;
import app.chat.identity.internal.ReleaseDtos.PublishRequest;
import app.chat.identity.internal.ReleaseDtos.Release;
import app.chat.identity.internal.ReleaseDtos.SaveRequest;
import app.chat.shared.web.ApiException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 更新内容：超级管理员自己写，每一轮更新一版，版本号自动加。发布后所有公司的人「动态」里多一条。
 * 发布过的一直留着，能改字，版本号不变。
 */
@Service
class ReleaseService implements ReleaseLookup {

    private static final Logger log = LoggerFactory.getLogger(ReleaseService.class);

    private final ReleaseRepository releases;
    private final AdminAccess access;
    private final ApplicationEventPublisher events;

    ReleaseService(ReleaseRepository releases, AdminAccess access, ApplicationEventPublisher events) {
        this.releases = releases;
        this.access = access;
        this.events = events;
    }

    @Transactional(readOnly = true)
    List<Release> published() {
        return releases.published();
    }

    @Transactional(readOnly = true)
    Board board(UUID userId) {
        access.requirePlatformAdmin(userId);
        return new Board(releases.draft().orElse(null), releases.published());
    }

    /** 存草稿（只有一份，盖掉旧的）。一条字都没有就是不要草稿了。 */
    @Transactional
    Board saveDraft(UUID userId, SaveRequest body) {
        access.requirePlatformAdmin(userId);
        releases.lock();
        releases.deleteDraft();
        var items = written(body.items());
        if (!items.isEmpty()) {
            releases.insertDraft(items, body.big());
        }
        return new Board(releases.draft().orElse(null), releases.published());
    }

    @Transactional
    Release publish(UUID userId, PublishRequest body) {
        access.requirePlatformAdmin(userId);
        var items = complete(body.items());
        releases.lock();
        var version = releases.latest().map(last -> last.next(items, body.big())).orElse(ReleaseVersion.FIRST);
        if (!version.toString().equals(body.version())) {
            throw new ApiException(HttpStatus.CONFLICT, "release_version_changed", "Another release was just published");
        }
        releases.deleteDraft();
        var id = releases.insertPublished(version, items);
        events.publishEvent(new ReleaseEvents.Published(id, releases.everyone()));
        log.info("Release notes {} published by {}", version, userId);
        return releases.published(List.of(id)).getFirst();
    }

    @Transactional
    Release edit(UUID userId, UUID id, SaveRequest body) {
        access.requirePlatformAdmin(userId);
        if (!releases.updatePublished(id, complete(body.items()))) {
            throw notFound();
        }
        return releases.published(List.of(id)).getFirst();
    }

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, Brief> briefs(Set<UUID> ids) {
        return releases.published(ids).stream().collect(Collectors.toMap(Release::id, r -> {
            var first = r.items().getFirst();
            return new Brief(r.id(), r.version(), first.title(), first.titleEn(), r.items().size());
        }));
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "release_not_found", "Release not found");
    }

    private static List<Item> written(List<Item> items) {
        return items.stream().filter(item -> !item.empty()).toList();
    }

    /** 要给大家看的：至少一条，每条都有中文标题。 */
    private static List<Item> complete(List<Item> all) {
        var items = written(all);
        if (items.isEmpty() || items.stream().anyMatch(item -> item.title() == null)) {
            throw ApiException.invalidField("items", "title_required", "Every item needs a title");
        }
        return items;
    }
}
