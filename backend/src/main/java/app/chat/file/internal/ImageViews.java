package app.chat.file.internal;

import app.chat.file.FileStorage;
import app.chat.file.internal.AttachmentRepository.PendingPlay;
import app.chat.shared.image.Images;
import jakarta.annotation.PreDestroy;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 图片的屏幕版（2026-12-17，V65）：手机拍的原图常常 3–8 MB，在聊天里点开要等很久。这里在后台缩一份最长边 2560 的 JPEG，
 * 聊天里点开看这份（/api/files/{id}/play，和视频的播放版共用 play_* 字段），下载、放大细看还是原图。像 Telegram、WhatsApp 那样。
 *
 * <p>一次做一张（解码大图要几十 MB 内存）。比原图小不到两成的不用，直接看原图。有透明通道的、gif、webp 不做。
 * 排队记在数据库里（play_state = 'pending'），重启、部署后接着做；以前发的图由 V65 排进队里慢慢补。日志不记文件名（ADR-0011）。
 */
@Component
class ImageViews {

    private static final Logger log = LoggerFactory.getLogger(ImageViews.class);

    /** 屏幕版的最长边：手机屏幕（三倍屏）和电脑全屏看都够清楚 */
    static final int LONG_SIDE = 2560;
    /** 原图小于这个不做（V65 里也是这个数）：本来就不大，省不了多少 */
    static final long MIN_BYTES = 512 * 1024;
    /** 整张解码最多这么多像素（约 48 MB 内存），再大的隔行隔列读 */
    static final long MAX_DECODE_PIXELS = 16_000_000L;
    /** 做出来至少小两成才用 */
    static final double MIN_SAVING = 0.2;
    /** 读文件头（EXIF 方向）读多少 */
    private static final int HEAD = 128 * 1024;

    private final AttachmentRepository attachments;
    private final FileStorage storage;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(
        Thread.ofPlatform().daemon().priority(Thread.MIN_PRIORITY).name("image-view").factory());
    private final AtomicBoolean scheduled = new AtomicBoolean();

    ImageViews(AttachmentRepository attachments, FileStorage storage) {
        this.attachments = attachments;
        this.storage = storage;
    }

    /** 这张图要不要做屏幕版：JPEG、PNG，而且不太小 */
    static boolean wanted(String mimeType, long size) {
        return size >= MIN_BYTES && ("image/jpeg".equals(mimeType) || "image/png".equals(mimeType));
    }

    /** 排进队：事务提交以后（有事务的话）开始做 */
    void queue(UUID attachmentId) {
        attachments.queuePlay(attachmentId);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    wake();
                }
            });
        } else {
            wake();
        }
    }

    /** 重启、部署前没做完的和 V65 排进去的老图片，过一会儿接着做；平时有新的会马上叫醒 */
    @Scheduled(initialDelayString = "PT30S", fixedDelayString = "PT5M")
    void resume() {
        wake();
    }

    void wake() {
        if (scheduled.compareAndSet(false, true)) {
            worker.execute(() -> {
                scheduled.set(false);
                drain();
            });
        }
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    /** 一张接一张做，直到队里没有了 */
    void drain() {
        while (!Thread.currentThread().isInterrupted()) {
            PendingPlay next;
            try {
                next = attachments.nextPendingView().orElse(null);
            } catch (RuntimeException e) {
                log.warn("image.view_queue_failed reason={}", e.getClass().getSimpleName());
                return;
            }
            if (next == null) {
                return;
            }
            try {
                process(next);
            } catch (IOException | RuntimeException | OutOfMemoryError e) {
                log.info("image.view_failed id={} reason={}", next.id(), e.getClass().getSimpleName());
                try {
                    attachments.endPlay(next.id(), "failed");
                } catch (RuntimeException again) {
                    return;
                }
            }
        }
    }

    void process(PendingPlay next) throws IOException {
        long began = System.currentTimeMillis();
        byte[] head;
        try (InputStream in = storage.open(next.objectKey())) {
            head = in.readNBytes(HEAD);
        }
        var mime = Images.sniff(head, head.length);
        if (!wanted(mime, next.size())) {
            attachments.endPlay(next.id(), "skipped");
            return;
        }
        Images.Size size;
        try (InputStream in = storage.open(next.objectKey())) {
            size = Images.size(in);
        }
        int orientation = "image/jpeg".equals(mime) ? Images.exifOrientation(head, head.length) : 1;
        byte[] view;
        try (InputStream in = storage.open(next.objectKey())) {
            view = Images.screenJpeg(in, size, orientation, LONG_SIDE, MAX_DECODE_PIXELS);
        }
        if (view == null || view.length > next.size() * (1 - MIN_SAVING)) {
            attachments.endPlay(next.id(), "skipped");
            return;
        }
        var key = storage.newKey();
        storage.store(key, new ByteArrayInputStream(view), AttachmentService.MAX_IMAGE_BYTES);
        if (!attachments.finishPlay(next.id(), key, view.length)) {
            // 做的时候被删了
            storage.delete(key);
            return;
        }
        log.info("image.view_done id={} size={} view_size={} ms={}", next.id(), next.size(), view.length,
            System.currentTimeMillis() - began);
    }
}
