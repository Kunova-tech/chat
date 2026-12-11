package app.chat.file.internal;

import app.chat.file.DriveEvents;
import app.chat.file.internal.DriveCommentRepository.CommentRow;
import app.chat.file.internal.DriveService.Role;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 文件评论（ADR-0029）。能打开这个文件的人都能看、写评论；回复只有一层。可以对着某一页（PDF、Office 预览的页码）。
 * 被 @ 的人（也要能打开这个文件）和被回复的人在「动态」里收到。解决：写这条评论的人或者能编辑这个文件的人；
 * 删：自己写的，或者这个文件的主人（频道里是团队负责人）。日志只记 id，不记内容（ADR-0011）。
 */
@Service
class DriveComments {

    private static final Logger log = LoggerFactory.getLogger(DriveComments.class);

    static final int MAX_BODY = 2000;
    static final int MAX_MENTIONS = 20;
    static final int COMMENTS_PER_HOUR = 300;

    record Person(UUID id, String name, String avatarUrl) {
    }

    /** 一条评论；回复在 replies 里（回复自己的 replies 是空的） */
    record CommentView(UUID id, UUID parentId, Person author, String body, List<Person> mentions, Integer page,
                       Integer version, Instant createdAt, boolean resolved, Person resolvedBy, Instant resolvedAt,
                       boolean canResolve, boolean canDelete, List<CommentView> replies) {
    }

    /** 一个文件的评论：open 是没解决的条数 */
    record Comments(UUID itemId, int open, List<CommentView> comments) {
    }

    private final DriveService service;
    private final DriveCommentRepository comments;
    private final UserDirectory directory;
    private final ApplicationEventPublisher events;
    private final RateLimiter limiter;

    DriveComments(DriveService service, DriveCommentRepository comments, UserDirectory directory,
                  ApplicationEventPublisher events, RateLimiter limiter) {
        this.service = service;
        this.comments = comments;
        this.directory = directory;
        this.events = events;
        this.limiter = limiter;
    }

    @Transactional(readOnly = true)
    Comments list(UUID userId, UUID itemId) {
        var row = service.visibleRow(itemId, userId);
        if (row.folder()) {
            throw notFound();
        }
        var role = service.roleOf(itemId, userId);
        var rows = comments.list(itemId);
        var ids = new LinkedHashSet<UUID>();
        for (var c : rows) {
            ids.add(c.authorId());
            ids.add(c.resolvedBy());
            ids.addAll(c.mentions());
        }
        ids.remove(null);
        var people = ids.isEmpty() ? Map.<UUID, UserSummary>of() : directory.findAll(ids);
        var top = new LinkedHashMap<UUID, CommentRow>();
        var replies = new LinkedHashMap<UUID, List<CommentView>>();
        for (var c : rows) {
            if (c.parentId() == null) {
                top.put(c.id(), c);
            } else {
                replies.computeIfAbsent(c.parentId(), k -> new ArrayList<>())
                    .add(view(c, people, userId, role, null, List.of()));
            }
        }
        var result = new ArrayList<CommentView>();
        int open = 0;
        for (var c : top.values()) {
            if (c.resolvedAt() == null) {
                open++;
            }
            result.add(view(c, people, userId, role, c, replies.getOrDefault(c.id(), List.of())));
        }
        return new Comments(itemId, open, result);
    }

    /**
     * 写一条评论或回复（parentId 是要回复的那条；回复的回复算回复那条最上面的）。body 1–2000 字；page 从 1 开始，回复不带页。
     * mentionIds 里打不开这个文件的人不算（不报错，也收不到）
     */
    @Transactional
    CommentView add(UUID userId, UUID itemId, String body, UUID parentId, Integer page, Collection<UUID> mentionIds) {
        var row = service.visibleRow(itemId, userId);
        if (row.folder()) {
            throw notFound();
        }
        var role = service.roleOf(itemId, userId);
        var text = body == null ? "" : body.strip();
        if (text.isEmpty() || text.codePointCount(0, text.length()) > MAX_BODY) {
            throw ApiException.invalidField("body", "invalid", "Write 1 to 2000 characters");
        }
        if (page != null && (page < 1 || page > 100_000)) {
            throw ApiException.invalidField("page", "invalid", "Pages start at 1");
        }
        long wait = limiter.acquire("drive-comment:" + userId, COMMENTS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        CommentRow root = null;
        if (parentId != null) {
            var parent = comments.find(parentId).filter(c -> c.itemId().equals(itemId))
                .orElseThrow(DriveComments::commentNotFound);
            root = parent.parentId() == null ? parent : comments.find(parent.parentId()).orElseThrow(DriveComments::commentNotFound);
            page = null;
        }
        var mentions = new ArrayList<UUID>();
        if (mentionIds != null) {
            for (var id : new LinkedHashSet<>(mentionIds)) {
                if (id != null && !id.equals(userId) && mentions.size() < MAX_MENTIONS && canOpen(itemId, id)) {
                    mentions.add(id);
                }
            }
        }
        var comment = new CommentRow(UUID.randomUUID(), itemId, root == null ? null : root.id(), userId, text,
            List.copyOf(mentions), page, row.version(), null, null, Instant.now());
        comments.insert(comment);
        var recipients = new LinkedHashSet<>(mentions);
        if (root != null && root.authorId() != null && !root.authorId().equals(userId) && canOpen(itemId, root.authorId())) {
            recipients.add(root.authorId());
        }
        if (!recipients.isEmpty()) {
            events.publishEvent(new DriveEvents.Commented(itemId, comment.id(), userId, List.copyOf(recipients)));
        }
        log.info("drive.commented item={} comment={} mentions={}", itemId, comment.id(), mentions.size());
        var shown = new ArrayList<>(mentions);
        shown.add(userId);
        var people = directory.findAll(shown);
        var saved = comments.find(comment.id()).orElseThrow();
        return view(saved, people, userId, role, root == null ? saved : root, List.of());
    }

    /** 标成已解决或者改回没解决（只对最上面那一条） */
    @Transactional
    void resolve(UUID userId, UUID itemId, UUID commentId, boolean resolved) {
        service.visibleRow(itemId, userId);
        var role = service.roleOf(itemId, userId);
        var c = comments.find(commentId).filter(x -> x.itemId().equals(itemId)).orElseThrow(DriveComments::commentNotFound);
        if (c.parentId() != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_comment_reply", "Resolve the comment, not a reply");
        }
        if (!canResolve(c, userId, role)) {
            throw ApiException.forbidden();
        }
        comments.resolve(commentId, userId, resolved);
    }

    @Transactional
    void delete(UUID userId, UUID itemId, UUID commentId) {
        service.visibleRow(itemId, userId);
        var role = service.roleOf(itemId, userId);
        var c = comments.find(commentId).filter(x -> x.itemId().equals(itemId)).orElseThrow(DriveComments::commentNotFound);
        if (!userId.equals(c.authorId()) && role != Role.OWNER) {
            throw ApiException.forbidden();
        }
        comments.delete(commentId);
        log.info("drive.comment_deleted item={} comment={}", itemId, commentId);
    }

    private boolean canOpen(UUID itemId, UUID userId) {
        return directory.find(userId).isPresent() && service.roleOrNull(itemId, userId) != null;
    }

    private static boolean canResolve(CommentRow root, UUID userId, Role role) {
        return userId.equals(root.authorId()) || role != Role.VIEWER;
    }

    private static CommentView view(CommentRow c, Map<UUID, UserSummary> people, UUID viewer, Role role, CommentRow root,
                                    List<CommentView> replies) {
        var mentions = c.mentions().stream().map(id -> person(people, id)).filter(Objects::nonNull).toList();
        return new CommentView(c.id(), c.parentId(), person(people, c.authorId()), c.body(), mentions, c.page(),
            c.version(), c.createdAt(), c.resolvedAt() != null, person(people, c.resolvedBy()), c.resolvedAt(),
            root != null && canResolve(root, viewer, role), viewer.equals(c.authorId()) || role == Role.OWNER, replies);
    }

    private static Person person(Map<UUID, UserSummary> people, UUID id) {
        if (id == null) {
            return null;
        }
        var u = people.get(id);
        return u == null ? new Person(id, null, null) : new Person(u.id(), u.displayName(), u.avatarUrl());
    }

    private static ApiException notFound() {
        return DriveService.notFound();
    }

    static ApiException commentNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "drive_comment_not_found", "That comment is gone");
    }
}
