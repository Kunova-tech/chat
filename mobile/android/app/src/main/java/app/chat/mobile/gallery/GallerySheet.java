package app.chat.mobile.gallery;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.LruCache;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.webkit.ValueCallback;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.ComponentDialog;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import app.chat.mobile.R;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

/**
 * 输入框「+」弹的原生相册面板（像 Telegram）：第一格拍照，后面是手机里的照片和视频，新的在前；点一下选上（角上是第几个），
 * 底下「发送」一起交给网页；往上滑铺满整个屏幕。网页那边是 frontend/src/native/gallerySheet.ts。
 *
 * 缩略图在这里直接画（以前是转成 base64 交给网页画，照片一多就卡）。选好以后只把每一项的 id、名字、大小交给网页，
 * 网页再用 readGalleryFile 一段一段读原文件（上传、发送队列都不用改），读的时候面板显示「正在准备 37%」，读完网页让它关掉。
 * 「拍照」「文件」也在这里直接开系统相机和选文件界面：网页那边没有用户点击，开不了 &lt;input type=file&gt;。
 */
public final class GallerySheet {

    /** 面板要外壳做的事 */
    /** 原生相机拍好、录好的：相册里的地址；视频消息另带时长（毫秒） */
    public interface ShotCallback {
        void onShot(Uri uri, boolean round, long durationMs);
    }

    public interface Host {
        /**
         * 选好了（或者拍好了、选了文件）：交给网页去读。previewId 不是 null 时不是「发送」，是点了那一格看大图：
         * 网页读好放进输入框（不发），打开看图（能编辑）
         */
        void onSend(JSArray items, String previewId);
        /** 点了「新建」里的一种（xlsx / docx / pptx）：面板已经关了，网页接着让人填名字。之后还会有 onClosed */
        default void onCreate(String kind) {}
        /** 面板关了 */
        void onClosed();
        /** problem：没打开相机的原因（PERMISSION / BLOCKED / UNAVAILABLE，CaptureChromeClient.Problem 的名字） */
        void takePhoto(ValueCallback<Uri[]> callback, ValueCallback<String> problem);
        void recordVideo(ValueCallback<Uri[]> callback, ValueCallback<String> problem);
        void pickFiles(ValueCallback<Uri[]> callback);
        /**
         * App 自己的相机（0.11.0 起，camera/live）：打开了返回 true，拍好、录好交给 done；打不开（安卓 10 以前）返回 false，
         * 面板改用系统相机。mode 是 PHOTO / VIDEO，note 是网页能不能收视频消息（相机里有没有「视频消息」模式）
         */
        default boolean openLiveCamera(String mode, boolean note, ShotCallback done) {
            return false;
        }
        void openAppSettings();
        /** 开了「打开 App 时验证身份」：面板也不让截屏、不在最近任务里露出来 */
        boolean secure();
    }

    private static final int PAGE = 90;
    private static final int PERMISSION_REQUEST = 7301;
    /** 同时读几张缩略图 */
    private static final int THREADS = 4;

    private final Activity activity;
    private final Context strings;
    private final SheetRules.Limits limits;
    private final Host host;
    private final Palette colors;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newFixedThreadPool(THREADS);
    private final LruCache<String, Bitmap> thumbs;
    private final Set<String> loadingThumbs = new HashSet<>();

    private ComponentDialog dialog;
    private FrameLayout root;
    private LinearLayout sheet;
    private View handleBar;
    private TextView pickMore;
    private LinearLayout body;
    private GridView grid;
    private Adapter adapter;
    private TextView partialText;
    private TextView emptyText;
    private TextView noticeText;
    private LinearLayout bar;
    private LinearLayout newRow;

    private final List<JSObject> items = new ArrayList<>();
    private final Map<String, JSObject> byId = new HashMap<>();
    private final List<String> selected = new ArrayList<>();
    private boolean more = false;
    private boolean loadingPage = false;
    private boolean loaded = false;
    private String access = GalleryRules.DENIED;
    private boolean askedOnce = false;
    private boolean blocked = false;
    private boolean expanded = false;
    /** 正在等网页读原文件：读了多少（0–1），没在读是 -1 */
    private double reading = -1;
    /** 网页能接「看大图」（openGallerySheet 的 preview，0.8.2 起）：点格子是看图，点圈才是选上；不能时点哪里都是选上 */
    private boolean previewOnTap;
    private boolean closing = false;
    private int topInset = 0;
    private int bottomInset = 0;
    private int cellSize = 0;

    public GallerySheet(Activity activity, boolean light, String lang, SheetRules.Limits limits, boolean previewOnTap, Host host) {
        this.activity = activity;
        this.previewOnTap = previewOnTap;
        this.limits = limits;
        this.host = host;
        this.colors = light ? Palette.LIGHT : Palette.DARK;
        // 文字跟网页的界面语言走（网页里可以和系统语言不一样）
        Configuration config = new Configuration(activity.getResources().getConfiguration());
        config.setLocale("en".equals(lang) ? Locale.ENGLISH : Locale.SIMPLIFIED_CHINESE);
        this.strings = activity.createConfigurationContext(config);
        int memory = (int) Math.min(Integer.MAX_VALUE, Runtime.getRuntime().maxMemory() / 8);
        this.thumbs = new LruCache<String, Bitmap>(Math.max(4 * 1024 * 1024, memory)) {
            @Override
            protected int sizeOf(String key, Bitmap value) {
                return value.getByteCount();
            }
        };
    }

    public boolean isShowing() {
        return dialog != null && dialog.isShowing() && !closing;
    }

    public void show() {
        dialog = new ComponentDialog(activity, android.R.style.Theme_Translucent_NoTitleBar);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            WindowCompat.setDecorFitsSystemWindows(window, false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            if (host.secure()) {
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            }
            var bars = WindowCompat.getInsetsController(window, window.getDecorView());
            bars.setAppearanceLightNavigationBars(colors.light);
        }
        dialog.getOnBackPressedDispatcher().addCallback(dialog, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (expanded) {
                    setExpanded(false);
                } else {
                    close();
                }
            }
        });
        dialog.setContentView(build());
        dialog.setOnDismissListener(d -> finished());
        dialog.show();
        // 权限窗关了、从系统设置回来时面板窗口拿回焦点：再看一次权限
        if (window != null) {
            window.getDecorView().getViewTreeObserver().addOnWindowFocusChangeListener(focused -> {
                if (focused) {
                    onWindowFocus();
                }
            });
        }
        // 从下面滑上来
        sheet.post(() -> {
            sheet.setTranslationY(sheet.getHeight());
            sheet.animate().translationY(0).setDuration(220).setInterpolator(new DecelerateInterpolator()).start();
        });
        checkAccess();
    }

    /** 滑下去再关；关了告诉网页 */
    public void close() {
        if (dialog == null || closing) {
            return;
        }
        closing = true;
        sheet.animate().translationY(sheet.getHeight()).setDuration(180).withEndAction(this::dismissNow).start();
        root.animate().alpha(0).setDuration(180).start();
    }

    /** 马上关（锁屏盖上来时，不等动画） */
    public void dismissNow() {
        if (dialog != null && dialog.isShowing()) {
            dialog.dismiss();
        } else {
            finished();
        }
    }

    private void finished() {
        if (dialog == null) {
            return;
        }
        dialog = null;
        pool.shutdownNow();
        thumbs.evictAll();
        if (creating != null) {
            host.onCreate(creating);
        }
        host.onClosed();
    }

    /** 网页读原文件读到哪了 */
    public void setProgress(double fraction) {
        if (reading < 0) {
            return;
        }
        reading = Math.max(0, Math.min(1, fraction));
        renderBar();
    }

    /** 网页读完了（error 为空）就关；读不出来回到挑选，提示换一张 */
    public void done(String error) {
        if (error == null || error.isEmpty()) {
            close();
            return;
        }
        reading = -1;
        showNotice(strings.getString(R.string.gallery_read_failed));
        renderBar();
    }

    // ---------- 权限和数据 ----------

    private void checkAccess() {
        String now = MediaGallery.access(activity);
        boolean changed = !now.equals(access);
        access = now;
        if (askedOnce && GalleryRules.DENIED.equals(access)) {
            // 问过了还是没给，系统也不再弹窗：只能去设置里开
            blocked = !ActivityCompat.shouldShowRequestPermissionRationale(activity, MediaGallery.firstPermission());
        }
        renderBody();
        if (!GalleryRules.DENIED.equals(access) && (changed || !loaded)) {
            loadPage(0);
        }
    }

    private void askAccess() {
        if (blocked) {
            host.openAppSettings();
            return;
        }
        askedOnce = true;
        ActivityCompat.requestPermissions(activity, MediaGallery.permissionsToAsk(), PERMISSION_REQUEST);
    }

    private void loadPage(int offset) {
        if (loadingPage) {
            return;
        }
        loadingPage = true;
        Context context = activity.getApplicationContext();
        new Thread(() -> {
            JSObject page = MediaGallery.list(context, offset, PAGE);
            main.post(() -> {
                loadingPage = false;
                if (dialog == null) {
                    return;
                }
                if (offset == 0) {
                    // 重新拿第一页（权限变了、相册多了新的）：整个换掉，已经选的还在的留着
                    items.clear();
                    byId.clear();
                }
                org.json.JSONArray list = page.optJSONArray("items");
                for (int i = 0; list != null && i < list.length(); i++) {
                    JSObject item = toJs(list.optJSONObject(i));
                    String id = item == null ? null : item.getString("id");
                    if (id != null && !byId.containsKey(id)) {
                        items.add(item);
                        byId.put(id, item);
                    }
                }
                selected.retainAll(byId.keySet());
                more = page.optBoolean("more", false);
                loaded = true;
                renderBody();
                renderBar();
            });
        }).start();
    }

    private static JSObject toJs(org.json.JSONObject json) {
        if (json == null) {
            return null;
        }
        if (json instanceof JSObject js) {
            return js;
        }
        try {
            return JSObject.fromJSONObject(json);
        } catch (JSONException e) {
            return null;
        }
    }

    private void toggle(JSObject item) {
        if (reading >= 0) {
            return;
        }
        hideNotice();
        String id = item.getString("id");
        SheetRules.Notice notice = SheetRules.toggle(selected, id, item.optLong("size"), item.getString("type"), limits);
        if (notice == SheetRules.Notice.TOO_LARGE) {
            showNotice(strings.getString(R.string.gallery_too_large, mb(limits.maxFileBytes), mb(limits.maxVideoBytes)));
        } else if (notice == SheetRules.Notice.TOO_MANY) {
            showNotice(strings.getString(R.string.gallery_too_many, limits.room));
        }
        adapter.notifyDataSetChanged();
        renderBar();
    }

    private void send() {
        if (reading >= 0 || selected.isEmpty()) {
            return;
        }
        startReading(selectedItems(), null);
    }

    private JSArray selectedItems() {
        JSArray list = new JSArray();
        for (String id : selected) {
            JSObject item = byId.get(id);
            if (item != null) {
                list.put(item);
            }
        }
        return list;
    }

    /**
     * 点了一格（不是圈）：像 Telegram 那样看大图。没选上的先选上（太大、满了照常提示、不看），
     * 连同已经选上的一起交给网页：网页放进输入框不发，打开看图，那里能左右翻、编辑，看完在输入框里发
     */
    private void preview(JSObject item) {
        if (reading >= 0) {
            return;
        }
        String id = item.getString("id");
        if (!selected.contains(id)) {
            toggle(item);
            if (!selected.contains(id)) {
                return;
            }
        }
        startReading(selectedItems(), id);
    }

    private void startReading(JSArray list, String previewId) {
        if (list.length() == 0) {
            return;
        }
        reading = 0;
        hideNotice();
        renderBar();
        host.onSend(list, previewId);
    }

    /**
     * 「相机」格：打开 App 自己的相机，拍照、录像、视频消息都在里面（0.11.1 起只有这一格）。
     * 打不开 App 的相机时（拿不到界面）退回系统相机拍照
     */
    private void openCamera() {
        if (reading >= 0) {
            return;
        }
        hideNotice();
        if (host.openLiveCamera("PHOTO", roundNotes, this::sendShot)) {
            return;
        }
        host.takePhoto(uris -> sendPicked(uris), this::cameraProblem);
    }

    /** 相机没打开：写出原因，不然看着像点了没反应。系统不再问权限时，点这行字去设置里开 */
    private void cameraProblem(String problem) {
        if (dialog == null) {
            return;
        }
        if ("BLOCKED".equals(problem)) {
            showNotice(strings.getString(R.string.gallery_camera_blocked));
            noticeText.setOnClickListener(v -> host.openAppSettings());
        } else if ("PERMISSION".equals(problem)) {
            showNotice(strings.getString(R.string.camera_no_permission));
        } else {
            showNotice(strings.getString(R.string.gallery_camera_unavailable));
        }
    }

    /** 底下的「文件」：系统的选文件界面，选好就发（大小由网页挡） */
    private void pickFiles() {
        if (reading >= 0) {
            return;
        }
        host.pickFiles(uris -> sendPicked(uris));
    }

    /** 网页能不能收视频消息（0.11.0 起的网页传 roundNotes: true）：原生相机里才有「视频消息」模式 */
    private boolean roundNotes = false;

    public void setRoundNotes(boolean value) {
        roundNotes = value;
    }

    /** 网页能新建文件（0.14.0 起，网页传 newFiles: true）：底下多一条「新建 表格 文档 演示」 */
    private boolean newFiles = false;
    /** 点了哪一种：等面板关好再告诉网页，不然填名字的窗口在面板后面，拿不到焦点 */
    private String creating;

    public void setNewFiles(boolean value) {
        newFiles = value;
    }

    private void create(String kind) {
        if (reading >= 0 || closing) {
            return;
        }
        creating = kind;
        close();
    }

    /** 原生相机拍好、录好：照片、视频和选的一样交给网页（先到发图预览）；视频消息带上 round、时长，网页直接发 */
    private void sendShot(Uri uri, boolean round, long durationMs) {
        if (uri == null || dialog == null) {
            return;
        }
        Context context = activity.getApplicationContext();
        new Thread(() -> {
            JSArray list = new JSArray();
            JSObject item = PickedFiles.describe(context, uri);
            if (round) {
                item.put("round", true);
                item.put("durationMs", durationMs);
            }
            list.put(item);
            main.post(() -> {
                if (dialog != null) {
                    startReading(list, null);
                }
            });
        }).start();
    }

    private void sendPicked(Uri[] uris) {
        if (uris == null || uris.length == 0 || dialog == null) {
            return;
        }
        Context context = activity.getApplicationContext();
        new Thread(() -> {
            JSArray list = new JSArray();
            int room = limits.room;
            for (Uri uri : uris) {
                if (list.length() >= room) {
                    break;
                }
                list.put(PickedFiles.describe(context, uri));
            }
            main.post(() -> {
                if (dialog != null) {
                    startReading(list, null);
                }
            });
        }).start();
    }

    // ---------- 界面 ----------

    private View build() {
        root = new FrameLayout(activity);
        root.setBackgroundColor(Color.argb(115, 0, 0, 0));
        root.setOnClickListener(v -> close());

        sheet = new LinearLayout(activity);
        sheet.setOrientation(LinearLayout.VERTICAL);
        sheet.setClickable(true);
        sheet.setBackground(sheetBackground(false));
        root.addView(sheet, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, collapsedHeight(), Gravity.BOTTOM));

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            topInset = bars.top;
            bottomInset = bars.bottom;
            sheet.setPadding(0, expanded ? topInset : 0, 0, bottomInset);
            return WindowInsetsCompat.CONSUMED;
        });

        // 顶上的小横条和标题：在这里上下拖铺满、缩回、关掉
        LinearLayout head = new LinearLayout(activity);
        head.setOrientation(LinearLayout.VERTICAL);
        handleBar = new View(activity);
        GradientDrawable handle = new GradientDrawable();
        handle.setColor(colors.line);
        handle.setCornerRadius(dp(2));
        handleBar.setBackground(handle);
        LinearLayout.LayoutParams handleLp = new LinearLayout.LayoutParams(dp(36), dp(4));
        handleLp.gravity = Gravity.CENTER_HORIZONTAL;
        handleLp.topMargin = dp(8);
        head.addView(handleBar, handleLp);

        LinearLayout titleRow = new LinearLayout(activity);
        titleRow.setOrientation(LinearLayout.HORIZONTAL);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        titleRow.setPadding(dp(16), dp(6), dp(8), dp(8));
        TextView title = text(strings.getString(R.string.gallery_title), 17, colors.text);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        titleRow.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        pickMore = text(strings.getString(R.string.gallery_pick_more), 14, colors.text);
        pickMore.setPadding(dp(12), dp(6), dp(12), dp(6));
        pickMore.setBackground(rounded(colors.violetSoft, dp(8)));
        pickMore.setOnClickListener(v -> askAccess());
        pickMore.setVisibility(View.GONE);
        titleRow.addView(pickMore);
        ImageView closeButton = icon(R.drawable.ic_sheet_close, colors.slate, 20);
        closeButton.setContentDescription(strings.getString(R.string.gallery_close));
        closeButton.setPadding(dp(10), dp(10), dp(10), dp(10));
        closeButton.setOnClickListener(v -> close());
        titleRow.addView(closeButton, new LinearLayout.LayoutParams(dp(44), dp(44)));
        head.addView(titleRow);
        head.setOnTouchListener(new DragToResize());
        sheet.addView(head);

        partialText = text(strings.getString(R.string.gallery_partial), 13, colors.slate);
        partialText.setPadding(dp(16), 0, dp(16), dp(8));
        partialText.setVisibility(View.GONE);
        sheet.addView(partialText);

        body = new LinearLayout(activity);
        body.setOrientation(LinearLayout.VERTICAL);
        sheet.addView(body, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        noticeText = text("", 13, colors.warn);
        noticeText.setPadding(dp(16), dp(8), dp(16), dp(4));
        noticeText.setVisibility(View.GONE);
        sheet.addView(noticeText);

        newRow = newFilesRow();
        sheet.addView(newRow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        bar = new LinearLayout(activity);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(12), dp(6), dp(12), dp(6));
        sheet.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(60)));
        renderBar();
        return root;
    }

    private void renderBody() {
        if (body == null) {
            return;
        }
        boolean partial = GalleryRules.PARTIAL.equals(access);
        pickMore.setVisibility(partial ? View.VISIBLE : View.GONE);
        partialText.setVisibility(partial ? View.VISIBLE : View.GONE);
        if (GalleryRules.DENIED.equals(access)) {
            grid = null;
            body.removeAllViews();
            body.addView(deniedView(), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            return;
        }
        if (grid == null) {
            body.removeAllViews();
            grid = new GridView(activity);
            grid.setVerticalSpacing(dp(2));
            grid.setHorizontalSpacing(dp(2));
            grid.setStretchMode(GridView.STRETCH_COLUMN_WIDTH);
            grid.setSelector(new ColorDrawable(Color.TRANSPARENT));
            grid.setClipToPadding(false);
            grid.setOverScrollMode(View.OVER_SCROLL_NEVER);
            adapter = new Adapter();
            grid.setAdapter(adapter);
            // 格子自己没接住的点击（点在边上）：第一格还是相机
            grid.setOnItemClickListener((parent, view, position, id) -> {
                if (position == 0 && cameraCells() > 0) {
                    openCamera();
                }
            });
            grid.setOnScrollListener(new AbsListView.OnScrollListener() {
                @Override
                public void onScrollStateChanged(AbsListView view, int state) {}

                @Override
                public void onScroll(AbsListView view, int first, int visible, int total) {
                    // 往下翻了：铺满（和网页面板一样）；快到底了再拿一页
                    View top = view.getChildAt(0);
                    if (!expanded && (first > 0 || (top != null && top.getTop() < -dp(16)))) {
                        setExpanded(true);
                    }
                    if (more && total > 0 && first + visible >= total - 12) {
                        loadPage(items.size());
                    }
                }
            });
            grid.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> fitColumns(r - l));
            body.addView(grid, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
            emptyText = text(strings.getString(R.string.gallery_empty), 14, colors.slate);
            emptyText.setGravity(Gravity.CENTER);
            emptyText.setPadding(dp(16), dp(16), dp(16), dp(24));
            body.addView(emptyText);
        }
        emptyText.setVisibility(loaded && items.isEmpty() ? View.VISIBLE : View.GONE);
        adapter.notifyDataSetChanged();
    }

    /** 格子大概 120dp 一个，至少 3 列 */
    private void fitColumns(int width) {
        if (width <= 0 || grid == null) {
            return;
        }
        int columns = Math.max(3, Math.round(width / (float) dp(120)));
        int size = (width - dp(2) * (columns - 1)) / columns;
        if (columns != grid.getNumColumns() || size != cellSize) {
            cellSize = size;
            grid.setNumColumns(columns);
            grid.post(() -> adapter.notifyDataSetChanged());
        }
    }

    private View deniedView() {
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(32), dp(16), dp(32), dp(16));
        ImageView picture = icon(R.drawable.ic_sheet_gallery, colors.violet, 48);
        box.addView(picture, new LinearLayout.LayoutParams(dp(56), dp(56)));
        TextView words = text(strings.getString(blocked ? R.string.gallery_blocked : R.string.gallery_need_access), 15, colors.text);
        words.setGravity(Gravity.CENTER);
        words.setPadding(0, dp(12), 0, dp(16));
        box.addView(words);
        TextView button = text(strings.getString(blocked ? R.string.gallery_open_settings : R.string.gallery_allow), 15, Color.WHITE);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setPadding(dp(20), dp(10), dp(20), dp(10));
        button.setBackground(rounded(colors.violet, dp(20)));
        button.setOnClickListener(v -> askAccess());
        box.addView(button, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return box;
    }

    private void renderBar() {
        if (bar == null) {
            return;
        }
        bar.removeAllViews();
        // 选了照片、正在读的时候收起来：这时要的是「发送」
        newRow.setVisibility(newFiles && selected.isEmpty() && reading < 0 ? View.VISIBLE : View.GONE);
        if (selected.isEmpty() && reading < 0) {
            bar.addView(tab(R.drawable.ic_sheet_gallery, R.string.gallery_tab_gallery, true, null), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
            bar.addView(tab(R.drawable.ic_sheet_file, R.string.gallery_tab_files, false, this::pickFiles),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
            return;
        }
        TextView count = text(selected.isEmpty() ? "" : strings.getString(R.string.gallery_selected, selected.size()), 14, colors.slate);
        bar.addView(count, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        LinearLayout sendButton = new LinearLayout(activity);
        sendButton.setOrientation(LinearLayout.HORIZONTAL);
        sendButton.setGravity(Gravity.CENTER);
        sendButton.setPadding(dp(18), 0, dp(20), 0);
        sendButton.setBackground(rounded(colors.violet, dp(21)));
        boolean busy = reading >= 0;
        sendButton.setAlpha(busy ? 0.7f : 1f);
        if (!busy) {
            sendButton.addView(icon(R.drawable.ic_sheet_send, Color.WHITE, 18), new LinearLayout.LayoutParams(dp(18), dp(18)));
        }
        TextView label = text(busy
            ? strings.getString(R.string.gallery_preparing, SheetRules.percent(reading))
            : strings.getString(R.string.gallery_send, selected.size()), 15, Color.WHITE);
        label.setTypeface(Typeface.DEFAULT_BOLD);
        label.setPadding(busy ? 0 : dp(8), 0, 0, 0);
        sendButton.addView(label);
        sendButton.setOnClickListener(v -> send());
        sendButton.setEnabled(!busy);
        bar.addView(sendButton, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(42)));
    }

    /** 「新建」一条：建好直接发到聊天（ADR-0041），颜色和网页「+」菜单里的一样 */
    private LinearLayout newFilesRow() {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(16), dp(8), dp(12), dp(2));
        row.addView(text(strings.getString(R.string.gallery_new), 13, colors.slate));
        row.addView(newFile("xlsx", R.drawable.ic_sheet_xlsx, R.string.gallery_new_xlsx, colors.light ? 0xff15876a : 0xff5fd6ad), newFileSize());
        row.addView(newFile("docx", R.drawable.ic_sheet_docx, R.string.gallery_new_docx, colors.light ? 0xff2f6fe0 : 0xff7fa7ff), newFileSize());
        row.addView(newFile("pptx", R.drawable.ic_sheet_pptx, R.string.gallery_new_pptx, colors.light ? 0xffa8660f : 0xfff2b45c), newFileSize());
        return row;
    }

    private LinearLayout.LayoutParams newFileSize() {
        // 字放大了跟着变高，至少 44dp 好点
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        lp.setMarginStart(dp(8));
        return lp;
    }

    private View newFile(String kind, int iconRes, int labelRes, int color) {
        LinearLayout button = new LinearLayout(activity);
        button.setOrientation(LinearLayout.HORIZONTAL);
        button.setGravity(Gravity.CENTER);
        button.setMinimumHeight(dp(44));
        button.setPadding(dp(6), 0, dp(6), 0);
        // 底色是图标颜色的 16%
        button.setBackground(rounded((color & 0x00ffffff) | 0x29000000, dp(14)));
        button.addView(icon(iconRes, color, 20), new LinearLayout.LayoutParams(dp(20), dp(20)));
        TextView label = text(strings.getString(labelRes), 14, colors.text);
        label.setPadding(dp(6), 0, 0, 0);
        label.setMaxLines(1);
        button.addView(label);
        button.setContentDescription(strings.getString(R.string.gallery_new) + " " + strings.getString(labelRes));
        button.setOnClickListener(v -> create(kind));
        return button;
    }

    private View tab(int iconRes, int labelRes, boolean current, Runnable onClick) {
        LinearLayout tab = new LinearLayout(activity);
        tab.setOrientation(LinearLayout.VERTICAL);
        tab.setGravity(Gravity.CENTER);
        int color = current ? colors.violet : colors.slate;
        tab.addView(icon(iconRes, color, 22), new LinearLayout.LayoutParams(dp(22), dp(22)));
        TextView label = text(strings.getString(labelRes), 12, color);
        label.setGravity(Gravity.CENTER);
        tab.addView(label);
        if (onClick != null) {
            tab.setOnClickListener(v -> onClick.run());
        }
        return tab;
    }

    private void showNotice(String message) {
        noticeText.setText(message);
        noticeText.setVisibility(View.VISIBLE);
    }

    private void hideNotice() {
        noticeText.setVisibility(View.GONE);
        noticeText.setOnClickListener(null);
        noticeText.setClickable(false);
    }

    private void setExpanded(boolean value) {
        if (expanded == value || sheet == null) {
            return;
        }
        expanded = value;
        int from = sheet.getHeight();
        int to = value ? root.getHeight() : collapsedHeight();
        handleBar.setVisibility(value ? View.INVISIBLE : View.VISIBLE);
        sheet.setBackground(sheetBackground(value));
        sheet.setPadding(0, value ? topInset : 0, 0, bottomInset);
        ValueAnimator animator = ValueAnimator.ofInt(from, to);
        animator.setDuration(220);
        animator.setInterpolator(new DecelerateInterpolator());
        animator.addUpdateListener(a -> {
            ViewGroup.LayoutParams lp = sheet.getLayoutParams();
            lp.height = (int) a.getAnimatedValue();
            sheet.setLayoutParams(lp);
        });
        animator.start();
    }

    /** 没铺满时的高度：屏幕的 62%，最多 560dp（和网页面板一样） */
    private int collapsedHeight() {
        int screen = activity.getResources().getDisplayMetrics().heightPixels;
        return Math.min(Math.round(screen * 0.62f), dp(560));
    }

    private Drawable sheetBackground(boolean full) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(colors.background);
        float r = full ? 0 : dp(18);
        shape.setCornerRadii(new float[] { r, r, r, r, 0, 0, 0, 0 });
        return shape;
    }

    /** 在标题那条上拖：往上铺满，往下缩回或关掉 */
    private final class DragToResize implements View.OnTouchListener {
        private float startY;

        @Override
        public boolean onTouch(View v, MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    startY = e.getRawY();
                    return true;
                case MotionEvent.ACTION_UP:
                    float dyDp = (e.getRawY() - startY) / activity.getResources().getDisplayMetrics().density;
                    int decision = SheetRules.afterDrag(dyDp, expanded);
                    if (decision == 1) setExpanded(true);
                    else if (decision == -1) setExpanded(false);
                    else if (decision == -2) close();
                    return true;
                default:
                    return true;
            }
        }
    }

    /** 回到前台、权限窗关掉以后再看一次权限（从系统设置里开了权限回来） */
    private void onWindowFocus() {
        if (dialog != null && !closing) {
            checkAccess();
        }
    }

    // ---------- 格子 ----------

    private final class Adapter extends BaseAdapter {
        @Override
        public int getCount() {
            // 第一格是相机（安卓 10 以下拍的存不进相册，不放）
            return items.size() + cameraCells();
        }

        @Override
        public Object getItem(int position) {
            int index = position - cameraCells();
            return index < 0 ? null : items.get(index);
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public int getViewTypeCount() {
            return 2;
        }

        @Override
        public int getItemViewType(int position) {
            // 0 相机、1 相册里的照片视频
            return position < cameraCells() ? 0 : 1;
        }

        @Override
        public View getView(int position, View convert, ViewGroup parent) {
            int size = cellSize > 0 ? cellSize : dp(120);
            int type = getItemViewType(position);
            if (type == 0) {
                View camera = convert != null ? convert : cameraView(R.drawable.ic_sheet_camera, R.string.gallery_camera, v -> openCamera());
                fitHeight(camera, size);
                return camera;
            }
            Cell cell = convert != null ? (Cell) convert.getTag() : new Cell();
            fitHeight(cell.root, size);
            cell.bind((JSObject) getItem(position));
            return cell.root;
        }
    }

    /** 相机格；安卓 10 以下没有 */
    private int cameraCells() {
        return Build.VERSION.SDK_INT >= 29 ? 1 : 0;
    }

    /**
     * 只改格子的高，不换掉 GridView 自己写在 LayoutParams 里的东西。
     * 以前每次 new 一个新的：GridView 量尺寸时先拿过第一格，它记下的「要正式加进来」被冲掉了，
     * 第一格画在屏幕上却没挂进窗口，点了没反应（0.10.1 / 0.10.2 / 0.11.0 的「拍照点不到」）
     */
    private static void fitHeight(View view, int size) {
        ViewGroup.LayoutParams lp = view.getLayoutParams();
        if (lp == null) {
            view.setLayoutParams(new AbsListView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, size));
        } else if (lp.height != size) {
            lp.height = size;
            view.setLayoutParams(lp);
        }
    }

    private View cameraView(int iconRes, int labelRes, View.OnClickListener onClick) {
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(colors.violetSoft);
        box.addView(icon(iconRes, colors.violet, 30), new LinearLayout.LayoutParams(dp(30), dp(30)));
        TextView label = text(strings.getString(labelRes), 13, colors.text);
        label.setGravity(Gravity.CENTER);
        label.setPadding(0, dp(6), 0, 0);
        box.addView(label);
        box.setContentDescription(strings.getString(labelRes));
        box.setOnClickListener(onClick);
        return box;
    }

    /** 一格：缩略图、视频时长、右上角的圈（选上了是第几个） */
    private final class Cell {
        final FrameLayout root = new FrameLayout(activity);
        final ImageView image = new ImageView(activity);
        final TextView duration;
        final TextView check;
        String id;

        Cell() {
            root.setTag(this);
            root.setBackgroundColor(colors.placeholder);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            root.addView(image, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            duration = text("", 11, Color.WHITE);
            duration.setPadding(dp(6), dp(1), dp(6), dp(1));
            duration.setBackground(rounded(Color.argb(128, 0, 0, 0), dp(8)));
            FrameLayout.LayoutParams durationLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.END);
            durationLp.setMargins(0, 0, dp(6), dp(6));
            root.addView(duration, durationLp);
            check = text("", 12, Color.WHITE);
            check.setGravity(Gravity.CENTER);
            check.setTypeface(Typeface.DEFAULT_BOLD);
            FrameLayout.LayoutParams checkLp = new FrameLayout.LayoutParams(dp(24), dp(24), Gravity.TOP | Gravity.END);
            checkLp.setMargins(0, dp(6), dp(6), 0);
            root.addView(check, checkLp);
            // 记下按在哪：点圈是选上，点别处看大图
            float[] down = new float[2];
            root.setOnTouchListener((v, e) -> {
                if (e.getActionMasked() == MotionEvent.ACTION_DOWN) {
                    down[0] = e.getX();
                    down[1] = e.getY();
                }
                return false;
            });
            root.setOnClickListener(v -> {
                JSObject item = id == null ? null : byId.get(id);
                if (item == null) {
                    return;
                }
                float density = activity.getResources().getDisplayMetrics().density;
                // 视频还是点哪里都选上：网页的看图只看图片
                if (previewOnTap && "image".equals(item.getString("kind")) && !SheetRules.onCheck(down[0], down[1], v.getWidth(), density)) {
                    preview(item);
                } else {
                    toggle(item);
                }
            });
        }

        void bind(JSObject item) {
            id = item.getString("id");
            boolean video = "video".equals(item.getString("kind"));
            String time = video ? SheetRules.duration(item.optLong("durationMs")) : "";
            duration.setText(time);
            duration.setVisibility(video ? View.VISIBLE : View.GONE);
            int order = SheetRules.order(selected, id);
            check.setText(order > 0 ? String.valueOf(order) : "");
            GradientDrawable ring = new GradientDrawable();
            ring.setShape(GradientDrawable.OVAL);
            ring.setColor(order > 0 ? colors.violet : Color.argb(60, 0, 0, 0));
            ring.setStroke(dp(2), Color.WHITE);
            check.setBackground(ring);
            float scale = order > 0 ? 0.88f : 1f;
            image.setScaleX(scale);
            image.setScaleY(scale);
            String name = item.getString("name");
            String label = video ? strings.getString(R.string.gallery_video, time) : strings.getString(R.string.gallery_photo);
            root.setContentDescription(TextUtils.isEmpty(name) ? label : label + " " + name);
            root.setSelected(order > 0);
            Bitmap known = thumbs.get(id);
            image.setImageBitmap(known);
            if (known == null) {
                loadThumb(id);
            }
        }
    }

    private void loadThumb(String id) {
        if (!loadingThumbs.add(id) || pool.isShutdown()) {
            return;
        }
        Context context = activity.getApplicationContext();
        int edge = Math.max(dp(96), Math.min(cellSize > 0 ? cellSize : dp(120), GalleryRules.MAX_THUMB));
        try {
            pool.execute(() -> {
                Bitmap bitmap = null;
                try {
                    bitmap = MediaGallery.thumbnailBitmap(context, id, edge);
                } catch (Exception e) {
                    // 读不出缩略图：留着灰格子
                }
                Bitmap done = bitmap;
                main.post(() -> {
                    loadingThumbs.remove(id);
                    if (done == null || dialog == null) {
                        return;
                    }
                    thumbs.put(id, done);
                    refreshVisible(id, done);
                });
            });
        } catch (java.util.concurrent.RejectedExecutionException e) {
            loadingThumbs.remove(id);
        }
    }

    /** 只换看得见的那一格，不整个刷新 */
    private void refreshVisible(String id, Bitmap bitmap) {
        if (grid == null) {
            return;
        }
        for (int i = 0; i < grid.getChildCount(); i++) {
            Object tag = grid.getChildAt(i).getTag();
            if (tag instanceof Cell cell && id.equals(cell.id)) {
                cell.image.setImageBitmap(bitmap);
            }
        }
    }

    // ---------- 小工具 ----------

    private TextView text(String value, int sp, int color) {
        TextView view = new TextView(activity);
        view.setText(value);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTextColor(color);
        return view;
    }

    private ImageView icon(int res, int color, int sizeDp) {
        ImageView view = new ImageView(activity);
        Drawable drawable = ContextCompat.getDrawable(activity, res);
        if (drawable != null) {
            drawable = drawable.mutate();
            drawable.setTintList(ColorStateList.valueOf(color));
        }
        view.setImageDrawable(drawable);
        view.setScaleType(ImageView.ScaleType.FIT_CENTER);
        view.setMinimumWidth(dp(sizeDp));
        view.setMinimumHeight(dp(sizeDp));
        return view;
    }

    private static GradientDrawable rounded(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(radius);
        return shape;
    }

    /** 25 MB、100 MB、2 GB（和网页 formatSize 一样按 1024 算） */
    private static String mb(long bytes) {
        if (bytes >= 1024L * 1024 * 1024) {
            double gb = bytes / (1024.0 * 1024.0 * 1024.0);
            return gb == Math.rint(gb) ? String.format(Locale.ROOT, "%d GB", (long) gb) : String.format(Locale.ROOT, "%.1f GB", gb);
        }
        double value = bytes / (1024.0 * 1024.0);
        return value == Math.rint(value) ? String.format(Locale.ROOT, "%d MB", (long) value) : String.format(Locale.ROOT, "%.1f MB", value);
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, activity.getResources().getDisplayMetrics()));
    }

    /** 深浅两套颜色，和网页 styles/tokens.css 一样 */
    private enum Palette {
        DARK(false, 0xff141e38, 0xfff5f7fa, 0xff8c94a8, 0xff8a69e8, 0x298a69e8, 0xfff2b65a, 0x24ffffff, 0xff1c2846),
        LIGHT(true, 0xffffffff, 0xff141a2e, 0xff5b6378, 0xff6e4fd8, 0x1a6e4fd8, 0xff965a00, 0x29141a2e, 0xffeceef5);

        final boolean light;
        final int background;
        final int text;
        final int slate;
        final int violet;
        final int violetSoft;
        final int warn;
        final int line;
        final int placeholder;

        Palette(boolean light, int background, int text, int slate, int violet, int violetSoft, int warn, int line, int placeholder) {
            this.light = light;
            this.background = background;
            this.text = text;
            this.slate = slate;
            this.violet = violet;
            this.violetSoft = violetSoft;
            this.warn = warn;
            this.line = line;
            this.placeholder = placeholder;
        }
    }

    /** 网页给的类型列表转成集合（小写） */
    public static Set<String> typeSet(JSArray types) {
        Set<String> set = new HashSet<>();
        if (types == null) {
            return set;
        }
        for (int i = 0; i < types.length(); i++) {
            String type = types.optString(i, "");
            if (!type.isEmpty()) {
                set.add(type.toLowerCase(Locale.ROOT));
            }
        }
        return set;
    }

}
