package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.LinkPreview;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 链接预览：发链接时气泡里的卡片。服务器去抓网页（{@link LinkPreviewFetcher}），结果按网址缓存在 link_previews，
 * 拿到的 7 天内、拿不到的 1 天内不再抓；没开放的 Google 文件只有 10 分钟，改了分享设置再贴就有名字。同一个网址同时只抓一次。
 *
 * <p>输入框里贴了链接，前端先问 {@link #lookup}（会等抓完），发消息时按 {@link #choose} 定这条消息用哪个网址；
 * 发的时候还没抓完的，在后台接着抓，抓到了发 {@link Ready}，由 MessageService 把这些消息推给会话成员（message.updated）。
 */
@Service
class LinkPreviewService {

    /** 抓完了，带这个网址的消息要刷新 */
    record Ready(String url) {
    }

    static final Duration FRESH_OK = Duration.ofDays(7);
    static final Duration FRESH_NONE = Duration.ofDays(1);
    static final Duration FRESH_LOCKED = Duration.ofMinutes(10);
    /** 发消息后多久内抓到的还补上卡片 */
    static final Duration LATE_WINDOW = Duration.ofMinutes(10);
    /** 一条消息最多看前几个网址 */
    static final int MAX_CANDIDATES = 3;
    /** 每人每小时最多让服务器去抓几个新网址（缓存里有的不算） */
    static final int LOOKUPS_PER_HOUR = 300;
    private static final Duration LOOKUP_WAIT = Duration.ofSeconds(12);

    private final LinkPreviewRepository rows;
    private final LinkPreviewFetcher fetcher;
    private final ApplicationEventPublisher events;
    private final RateLimiter limiter;
    private final ExecutorService pool = Executors.newFixedThreadPool(4,
        Thread.ofPlatform().daemon().name("link-preview-", 0).factory());
    private final ConcurrentHashMap<String, CompletableFuture<LinkPreview>> inFlight = new ConcurrentHashMap<>();

    LinkPreviewService(LinkPreviewRepository rows, LinkPreviewFetcher fetcher, ApplicationEventPublisher events,
                       RateLimiter limiter) {
        this.rows = rows;
        this.fetcher = fetcher;
        this.events = events;
        this.limiter = limiter;
    }

    /**
     * 输入框里的预览：网址要是一个完整的 http(s) 网址（400 invalid_url）。缓存里有就直接给，没有就去抓（最多等十几秒）；
     * 拿不到返回空。每人每小时最多抓 {@link #LOOKUPS_PER_HOUR} 个新网址，超了 429。
     */
    Optional<LinkPreview> lookup(String url, UUID userId) {
        var found = url == null ? List.<String>of() : Links.find(url);
        if (found.size() != 1 || !found.getFirst().equals(url)) {
            throw ApiException.invalidField("url", "invalid_url", "Not a web address");
        }
        var cached = fresh(url);
        if (cached.isPresent()) {
            return Optional.ofNullable(cached.get().preview());
        }
        long wait = limiter.acquire("link-preview:" + userId, LOOKUPS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        try {
            return Optional.ofNullable(fetchShared(url).get(LOOKUP_WAIT.toSeconds(), TimeUnit.SECONDS));
        } catch (TimeoutException e) {
            return Optional.empty();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    /**
     * 这条消息的卡片用哪个网址：前 {@link #MAX_CANDIDATES} 个网址里，先挑已经拿到预览的，再挑还没抓过的；
     * 都是抓过但拿不到的（或者没有网址）返回 null。
     */
    String choose(String body) {
        var links = Links.find(body);
        String untried = null;
        for (var url : links.subList(0, Math.min(MAX_CANDIDATES, links.size()))) {
            var cached = fresh(url);
            if (cached.isEmpty()) {
                if (untried == null) {
                    untried = url;
                }
            } else if (cached.get().ok()) {
                return url;
            }
        }
        return untried;
    }

    /** 定下来的网址还没在缓存里：事务提交后在后台抓，抓到了发 {@link Ready} */
    void fetchLater(String url) {
        if (url == null || fresh(url).isPresent()) {
            return;
        }
        Runnable start = () -> fetchShared(url).thenAccept(preview -> {
            if (preview != null) {
                events.publishEvent(new Ready(url));
            }
        });
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    start.run();
                }
            });
        } else {
            start.run();
        }
    }

    Optional<LinkPreviewRepository.StoredImage> image(UUID imageId) {
        return rows.image(imageId);
    }

    /** 缓存里还没过期的结果 */
    private Optional<LinkPreviewRepository.Cached> fresh(String url) {
        return rows.find(url).filter(c -> c.fetchedAt() != null
            && c.fetchedAt().plus(freshFor(c)).isAfter(Instant.now()));
    }

    private static Duration freshFor(LinkPreviewRepository.Cached c) {
        if (!c.ok()) {
            return FRESH_NONE;
        }
        return c.preview().title() == null && c.preview().description() == null ? FRESH_LOCKED : FRESH_OK;
    }

    /** 同一个网址同时只抓一次；抓完存进缓存。拿不到时结果是 null */
    private CompletableFuture<LinkPreview> fetchShared(String url) {
        var created = new boolean[1];
        var future = inFlight.computeIfAbsent(url, key -> {
            created[0] = true;
            return CompletableFuture.supplyAsync(() -> {
                var fetched = fetcher.fetch(key);
                rows.save(key, fetched);
                return rows.find(key).map(LinkPreviewRepository.Cached::preview).orElse(null);
            }, pool);
        });
        if (created[0]) {
            // 不能在 computeIfAbsent 里面挂：已经抓完的话会马上在这里删，ConcurrentHashMap 不让
            future.whenComplete((result, error) -> inFlight.remove(url, future));
        }
        return future;
    }
}
