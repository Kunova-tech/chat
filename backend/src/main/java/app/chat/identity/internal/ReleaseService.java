package app.chat.identity.internal;

import app.chat.identity.ReleaseEvents;
import app.chat.identity.ReleaseLookup;
import app.chat.identity.internal.ReleaseDtos.Board;
import app.chat.identity.internal.ReleaseDtos.Content;
import app.chat.identity.internal.ReleaseDtos.PublishRequest;
import app.chat.identity.internal.ReleaseDtos.Release;
import app.chat.identity.internal.ReleaseDtos.SaveRequest;
import app.chat.shared.web.ApiException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 更新内容：超级管理员自己写，每一轮更新一版，版本号自动加。发布后所有公司的人铃铛里多一条没读的。
 * 发布过的能改字（版本号不变），也能删（大家的铃铛里跟着没了）。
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

    /** 大家看的列表：不带是谁发布的（别的公司的人不用知道名字）。 */
    @Transactional(readOnly = true)
    List<Release> published(UUID userId) {
        return releases.published(userId).stream()
            .map(r -> new Release(r.id(), r.version(), r.publishedAt(), r.read(), null, r.content())).toList();
    }

    @Transactional
    void markRead(UUID userId, UUID id) {
        if (releases.markRead(userId, id)) {
            events.publishEvent(new ReleaseEvents.Changed(List.of(userId)));
        } else if (releases.published(userId, id).isEmpty()) {
            throw notFound();
        }
    }

    @Transactional
    void markAllRead(UUID userId) {
        if (releases.markAllRead(userId)) {
            events.publishEvent(new ReleaseEvents.Changed(List.of(userId)));
        }
    }

    @Transactional(readOnly = true)
    Board board(UUID userId) {
        access.requirePlatformAdmin(userId);
        return currentBoard(userId);
    }

    /** 存草稿（只有一份，盖掉旧的）。一个字都没有就是不要草稿了。 */
    @Transactional
    Board saveDraft(UUID userId, SaveRequest body) {
        access.requirePlatformAdmin(userId);
        releases.lock();
        releases.deleteDraft();
        if (!body.content().empty()) {
            releases.insertDraft(body.content(), body.level());
        }
        return currentBoard(userId);
    }

    @Transactional
    Release publish(UUID userId, PublishRequest body) {
        access.requirePlatformAdmin(userId);
        requireComplete(body.content());
        releases.lock();
        var version = releases.latest().map(last -> last.next(body.level())).orElse(ReleaseVersion.FIRST);
        if (!version.toString().equals(body.version())) {
            throw new ApiException(HttpStatus.CONFLICT, "release_version_changed", "Another release was just published");
        }
        releases.deleteDraft();
        var id = releases.insertPublished(version, body.content(), body.level(), userId);
        var everyone = releases.everyone();
        events.publishEvent(new ReleaseEvents.Published(id, everyone));
        events.publishEvent(new ReleaseEvents.Changed(everyone));
        log.info("Release notes {} published by {}", version, userId);
        return releases.published(userId, id).orElseThrow();
    }

    @Transactional
    Release edit(UUID userId, UUID id, SaveRequest body) {
        access.requirePlatformAdmin(userId);
        requireComplete(body.content());
        if (!releases.updatePublished(id, body.content())) {
            throw notFound();
        }
        events.publishEvent(new ReleaseEvents.Changed(releases.everyone()));
        return releases.published(userId, id).orElseThrow();
    }

    /** 删的是最新一版时，它的版本号空出来，下一版会再用。 */
    @Transactional
    void delete(UUID userId, UUID id) {
        access.requirePlatformAdmin(userId);
        releases.lock();
        if (!releases.deletePublished(id)) {
            throw notFound();
        }
        events.publishEvent(new ReleaseEvents.Changed(releases.everyone()));
        log.info("Release notes {} deleted by {}", id, userId);
    }

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, Brief> briefs(Set<UUID> ids) {
        return releases.briefs(ids).stream().collect(Collectors.toMap(Brief::id, Function.identity()));
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "release_not_found", "Release not found");
    }

    private Board currentBoard(UUID userId) {
        return new Board(releases.draft().orElse(null), releases.published(userId));
    }

    /** 要给大家看的：中文的标题和正文一定要有；英文可以整个不写，写了标题就要写正文，反过来也一样。 */
    private static void requireComplete(Content content) {
        if (content.title() == null) {
            throw ApiException.invalidField("content.title", "title_required", "A title is required");
        }
        if (content.body() == null) {
            throw ApiException.invalidField("content.body", "body_required", "The content is required");
        }
        if ((content.titleEn() == null) != (content.bodyEn() == null)) {
            throw ApiException.invalidField("content.titleEn", "english_incomplete", "English needs both a title and content");
        }
    }
}
