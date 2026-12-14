package app.chat.mobile.compress;

import android.content.Context;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import androidx.annotation.OptIn;
import androidx.media3.common.Effect;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.effect.FrameDropEffect;
import androidx.media3.effect.Presentation;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.DefaultEncoderFactory;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.EditedMediaItemSequence;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.ProgressHolder;
import androidx.media3.transformer.Transformer;
import androidx.media3.transformer.VideoEncoderSettings;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 发大视频前外壳自己压（0.7.0 起，和网页 chat/videoCompress.ts 一样的规矩，见 {@link CompressRules}）：
 * 相册面板里选的、分享进来的大视频不进网页，网页也就压不了，由这里用 Media3 Transformer（系统的硬件编解码器）
 * 压成长边 1280、约 2.5 Mbps 的 H.264 MP4，存在缓存的 compressed 文件夹里，再由 upload/ShellUpload 按新 id 传。
 *
 * <p>一次只压一个（手机上同时开几个编码器会卡）。压不了（格式不支持、HDR 转不了、出错）、太慢、压完不够小、中途停掉，
 * 都返回 null，网页照原文件传。日志只记大小和用时，不记文件名。
 */
@OptIn(markerClass = UnstableApi.class)
public final class VideoCompressor {

    private static final String TAG = "VideoCompressor";
    private static final String FOLDER = "compressed";
    /** 多久问一次进度 */
    private static final long POLL_MS = 500;

    public interface Progress {
        /** 0–1 */
        void fraction(double fraction);
    }

    /** 压好的文件：id 用来上传（{@link #open}）和删掉（{@link #discard}） */
    public static final class Result {
        public final String id;
        public final long size;

        Result(String id, long size) {
            this.id = id;
            this.size = size;
        }
    }

    private static final class Job {
        volatile boolean cancelled;
    }

    private static final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "video-compress"));
    private static final Map<String, Job> jobs = new ConcurrentHashMap<>();
    private static final AtomicBoolean cleaned = new AtomicBoolean(false);

    private VideoCompressor() {}

    /** 打开 App 时删掉上次留下的压好的文件（上次没传完就被关了、网页刷新了），每个进程只删一次 */
    public static void clearLeftovers(Context context) {
        if (!cleaned.compareAndSet(false, true)) {
            return;
        }
        File app = context.getApplicationContext().getCacheDir();
        worker.execute(() -> {
            File[] old = new File(app, FOLDER).listFiles();
            if (old != null) {
                for (File f : old) {
                    f.delete();
                }
            }
        });
    }

    /**
     * 排队压一个视频，压完（或者不压）在后台线程回调 done：压好的文件，或者 null（照原文件传）。
     * job 由网页给，用来停掉（{@link #cancel}）
     */
    public static void compress(Context context, String job, Uri source, long size, Progress progress,
                                java.util.function.Consumer<Result> done) {
        Job self = new Job();
        if (job == null || jobs.putIfAbsent(job, self) != null) {
            done.accept(null);
            return;
        }
        Context app = context.getApplicationContext();
        worker.execute(() -> {
            Result result = null;
            try {
                if (!self.cancelled) {
                    result = run(app, self, source, size, progress);
                }
            } catch (RuntimeException e) {
                Log.w(TAG, "compress failed: " + e.getClass().getSimpleName());
            } finally {
                jobs.remove(job, self);
            }
            done.accept(result);
        });
    }

    /** 不压了（网页删了附件、退出登录）：排着的不开始，正在压的马上停，回调 null */
    public static void cancel(String job) {
        Job j = job == null ? null : jobs.get(job);
        if (j != null) {
            j.cancelled = true;
        }
    }

    /** 从 offset 开始读压好的文件（外壳自己上传时用） */
    public static InputStream open(Context context, String id, long offset) throws IOException {
        if (!CompressRules.isSafeId(id)) {
            throw new IOException("bad id");
        }
        FileInputStream in = new FileInputStream(fileFor(context, id));
        in.getChannel().position(Math.max(0, offset));
        return in;
    }

    /** 压好的文件不要了（发出去了、删了附件） */
    public static void discard(Context context, String id) {
        if (CompressRules.isSafeId(id)) {
            fileFor(context, id).delete();
        }
    }

    private static File fileFor(Context context, String id) {
        return new File(new File(context.getApplicationContext().getCacheDir(), FOLDER), id + ".mp4");
    }

    /** 在 worker 线程上：读信息、定怎么压、交给 Transformer，等它压完 */
    private static Result run(Context context, Job self, Uri source, long givenSize, Progress progress) {
        long size = sizeOf(context, source, givenSize);
        CompressRules.Info info = readInfo(context, source);
        CompressRules.Plan plan = CompressRules.plan(size, info);
        if (plan == null || self.cancelled) {
            return null;
        }
        File dir = new File(context.getCacheDir(), FOLDER);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            return null;
        }
        String id = UUID.randomUUID().toString();
        File output = fileFor(context, id);
        Handler main = new Handler(Looper.getMainLooper());
        CountDownLatch finished = new CountDownLatch(1);
        AtomicBoolean ok = new AtomicBoolean(false);
        Transformer[] transformer = new Transformer[1];
        long begun = System.currentTimeMillis();
        main.post(() -> {
            try {
                transformer[0] = build(context, ok, finished);
                transformer[0].start(composition(source, plan), output.getAbsolutePath());
            } catch (RuntimeException e) {
                Log.w(TAG, "start failed: " + e.getClass().getSimpleName());
                finished.countDown();
            }
        });
        long limit = CompressRules.timeoutMs(info.durationSec);
        ProgressHolder holder = new ProgressHolder();
        double[] fraction = {0};
        int[] shown = {-1};
        try {
            while (!finished.await(POLL_MS, TimeUnit.MILLISECONDS)) {
                if (self.cancelled || CompressRules.tooSlow(System.currentTimeMillis() - begun, fraction[0], limit)) {
                    stop(main, transformer);
                    output.delete();
                    return null;
                }
                main.post(() -> {
                    Transformer t = transformer[0];
                    if (t != null && t.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) {
                        fraction[0] = holder.progress / 100.0;
                        if (holder.progress != shown[0]) {
                            shown[0] = holder.progress;
                            progress.fraction(fraction[0]);
                        }
                    }
                });
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            stop(main, transformer);
            output.delete();
            return null;
        }
        long smaller = output.length();
        Log.i(TAG, "video compress: " + size + " -> " + smaller + " bytes in " + (System.currentTimeMillis() - begun) + " ms");
        if (!ok.get() || self.cancelled || !CompressRules.smallEnough(size, smaller)) {
            output.delete();
            return null;
        }
        progress.fraction(1);
        return new Result(id, smaller);
    }

    private static Transformer build(Context context, AtomicBoolean ok, CountDownLatch finished) {
        DefaultEncoderFactory encoders = new DefaultEncoderFactory.Builder(context)
            // 指定了码率，Transformer 就会重新编码（不然 720p 的 H.264 会原样拷过去，一点也不小）
            .setRequestedVideoEncoderSettings(new VideoEncoderSettings.Builder().setBitrate(CompressRules.TARGET_VIDEO_BPS).build())
            // 这台手机的编码器不支持这个大小时让它自己往下调
            .setEnableFallback(true)
            .build();
        return new Transformer.Builder(context)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            // 原来是 AAC 的原样拷过去，别的（Opus 之类）重新编码成 AAC
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .setEncoderFactory(encoders)
            .setLooper(Looper.getMainLooper())
            .addListener(new Transformer.Listener() {
                @Override
                public void onCompleted(Composition composition, ExportResult result) {
                    ok.set(true);
                    finished.countDown();
                }

                @Override
                public void onError(Composition composition, ExportResult result, ExportException e) {
                    Log.w(TAG, "export failed: " + e.getErrorCodeName());
                    finished.countDown();
                }
            })
            .build();
    }

    private static Composition composition(Uri source, CompressRules.Plan plan) {
        List<Effect> effects = new ArrayList<>();
        if (plan.capFrameRate) {
            // 60 帧、慢动作的降到 30 帧（放在最前面，后面的少处理一半的帧）
            effects.add(FrameDropEffect.createDefaultFrameDropEffect(CompressRules.MAX_FPS));
        }
        if (plan.shortSide > 0) {
            // 按短边缩：竖拍的还是竖的
            effects.add(Presentation.createForShortSide(plan.shortSide));
        }
        EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(source))
            .setEffects(new Effects(Collections.emptyList(), effects))
            .build();
        return new Composition.Builder(new EditedMediaItemSequence.Builder(item).build())
            // HDR（新 iPhone、安卓旗舰录的）转成普通的 SDR：H.264 在别的设备上才都放得了
            .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
            .build();
    }

    /** 在主线程上停掉 Transformer，等它真停了再删文件 */
    private static void stop(Handler main, Transformer[] transformer) {
        CountDownLatch stopped = new CountDownLatch(1);
        main.post(() -> {
            try {
                if (transformer[0] != null) {
                    transformer[0].cancel();
                }
            } catch (RuntimeException e) {
                // 已经停了
            }
            stopped.countDown();
        });
        try {
            stopped.await(5, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static long sizeOf(Context context, Uri source, long given) {
        try (ParcelFileDescriptor fd = context.getContentResolver().openFileDescriptor(source, "r")) {
            long size = fd == null ? -1 : fd.getStatSize();
            return size > 0 ? size : given;
        } catch (Exception e) {
            return given;
        }
    }

    /** 读宽高、时长（MediaMetadataRetriever），帧率和声音类型（MediaExtractor）；读不出来返回 null */
    private static CompressRules.Info readInfo(Context context, Uri source) {
        int width;
        int height;
        double durationSec;
        double fps = 0;
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(context, source);
            if (!"yes".equals(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO))) {
                return null;
            }
            width = parseInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            height = parseInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            durationSec = parseInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)) / 1000.0;
            if (Build.VERSION.SDK_INT >= 28 && durationSec > 0) {
                fps = parseInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)) / durationSec;
            }
        } catch (RuntimeException e) {
            return null;
        } finally {
            try {
                retriever.release();
            } catch (Exception e) {
                // 不要紧
            }
        }
        String audio = null;
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(context, source, null);
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat format = extractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (mime == null) {
                    continue;
                }
                if (mime.startsWith("audio/") && audio == null) {
                    audio = CompressRules.audioMime(mime);
                } else if (mime.startsWith("video/") && fps <= 0 && format.containsKey(MediaFormat.KEY_FRAME_RATE)) {
                    fps = frameRate(format);
                }
            }
        } catch (IOException | RuntimeException e) {
            // 读不出声音和帧率：当没声音（Transformer 照样会带上）、帧率不知道（不降帧）
        } finally {
            extractor.release();
        }
        return new CompressRules.Info(width, height, durationSec, CompressRules.fps(fps), audio);
    }

    private static double frameRate(MediaFormat format) {
        try {
            return format.getInteger(MediaFormat.KEY_FRAME_RATE);
        } catch (ClassCastException e) {
            return format.getFloat(MediaFormat.KEY_FRAME_RATE);
        }
    }

    private static int parseInt(String value) {
        try {
            return value == null ? 0 : Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }
}
