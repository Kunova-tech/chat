package app.chat.mobile.call;

import android.animation.ValueAnimator;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.ComponentActivity;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.graphics.drawable.RoundedBitmapDrawable;
import androidx.core.graphics.drawable.RoundedBitmapDrawableFactory;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import app.chat.mobile.R;
import app.chat.mobile.call.live.Avatars;
import com.getcapacitor.CapConfig;
import java.lang.ref.WeakReference;

/**
 * 锁屏或者手机在别的界面时的来电界面：亮屏、显示在锁屏上面。30 秒没接自己关掉。
 * 样子和网页手机版的来电界面（calls/IncomingCall.tsx 的 is-full）一样：大头像外面两圈会呼吸的光，名字，
 * 「部门 · 邀请你语音通话」，下面红色「拒绝」、绿色「接听」两个圆按钮；深浅色跟网页上次告诉外壳的一样（没告诉过就跟系统）。
 * 接听时先要解锁（系统会让人输密码或指纹），再打开 App。
 */
public class IncomingCallActivity extends ComponentActivity {

    private static final String PREFS = "chat_incoming_call";
    private static final String KEY_LIGHT = "light";

    /** 网页 styles/tokens.css 的颜色：深色 / 浅色 */
    private static final class Palette {
        final int night;
        final int glow;
        final int ink;
        final int slate;
        final int ring;
        final int ringOuter;
        final int dangerSolid;
        final int okSolid;

        Palette(boolean light) {
            night = Color.parseColor(light ? "#f4f5fa" : "#0c1628");
            // --violet-soft 叠在底色上
            glow = Color.parseColor(light ? "#e6e2f6" : "#1e2347");
            ink = Color.parseColor(light ? "#141a2e" : "#f5f7fa");
            slate = Color.parseColor(light ? "#5b6378" : "#8c94a8");
            // rgb(124 92 255 / 0.18)、rgb(124 92 255 / 0.08)
            ring = Color.argb(46, 124, 92, 255);
            ringOuter = Color.argb(20, 124, 92, 255);
            // 上面是白图标，用 --danger-solid、--ok-solid
            dangerSolid = Color.parseColor(light ? "#c2334f" : "#d03a50");
            okSolid = Color.parseColor(light ? "#13805c" : "#178a63");
        }
    }

    /** 正在显示的来电界面：取消来电（type=call_cancel）时收起它 */
    private static WeakReference<IncomingCallActivity> showing = new WeakReference<>(null);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = this::finish;
    private String callId;
    private ValueAnimator pulse;

    /** 网页告诉外壳的深浅色（ChatShellPlugin.setTheme）记下来：App 关着时弹的来电界面也用它 */
    public static void rememberTheme(Context context, boolean light) {
        prefs(context).edit().putBoolean(KEY_LIGHT, light).apply();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private boolean light() {
        SharedPreferences prefs = prefs(this);
        if (prefs.contains(KEY_LIGHT)) {
            return prefs.getBoolean(KEY_LIGHT, false);
        }
        int night = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return night != Configuration.UI_MODE_NIGHT_YES;
    }

    /** 正在显示的是这个来电就关掉；别的来电、没在显示都不管 */
    static void finishIfShowing(String callId) {
        IncomingCallActivity activity = showing.get();
        if (activity != null && callId.equals(activity.callId)) {
            activity.runOnUiThread(activity::finish);
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        String callId = getIntent().getStringExtra(IncomingCall.EXTRA_CALL_ID);
        String conversationId = getIntent().getStringExtra(IncomingCall.EXTRA_CONVERSATION_ID);
        String name = getIntent().getStringExtra(IncomingCall.EXTRA_CALLER_NAME);
        if (callId == null || conversationId == null) {
            finish();
            return;
        }
        this.callId = callId;
        showing = new WeakReference<>(this);
        CallPayload call = new CallPayload(callId, conversationId, name == null ? "" : name,
            getIntent().getStringExtra(IncomingCall.EXTRA_AVATAR_URL), getIntent().getStringExtra(IncomingCall.EXTRA_KIND),
            getIntent().getStringExtra(IncomingCall.EXTRA_URL), false, getIntent().getStringExtra(IncomingCall.EXTRA_CALLER_ID),
            getIntent().getStringExtra(IncomingCall.EXTRA_DEPARTMENT));
        boolean light = light();
        // 画到状态栏、手势条下面，图标深浅跟着底色
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(light);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightNavigationBars(light);
        setContentView(build(call, new Palette(light)));
        handler.postDelayed(timeout, IncomingCall.RING_MILLIS);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(timeout);
        if (pulse != null) {
            pulse.cancel();
        }
        if (showing.get() == this) {
            showing = new WeakReference<>(null);
        }
        super.onDestroy();
    }

    private View build(CallPayload call, Palette colors) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        // 顶上一团淡紫的光，往下渐渐变成底色（网页：radial-gradient(120% 70% at 50% 0%, --violet-soft, transparent 70%)）
        GradientDrawable background = new GradientDrawable();
        background.setGradientType(GradientDrawable.RADIAL_GRADIENT);
        background.setColors(new int[] {colors.glow, colors.night, colors.night});
        background.setGradientCenter(0.5f, 0f);
        background.setGradientRadius(getResources().getDisplayMetrics().heightPixels * 0.7f);
        box.setBackground(background);
        ViewCompat.setOnApplyWindowInsetsListener(box, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(dp(24) + bars.left, Math.max(dp(80), bars.top), dp(24) + bars.right, Math.max(dp(48), bars.bottom + dp(24)));
            return WindowInsetsCompat.CONSUMED;
        });

        // 头像和两圈光：和网页一样外圈比头像大 52dp、104dp，慢慢呼吸
        int avatarSize = dp(124);
        FrameLayout hero = new FrameLayout(this);
        View outer = disc(colors.ringOuter);
        View inner = disc(colors.ring);
        hero.addView(outer, centered(avatarSize + dp(104)));
        hero.addView(inner, centered(avatarSize + dp(52)));
        ImageView avatar = new ImageView(this);
        avatar.setScaleType(ImageView.ScaleType.CENTER_CROP);
        String seed = call.callerId != null ? call.callerId : call.conversationId;
        avatar.setImageDrawable(Avatars.INSTANCE.initials(this, seed, call.callerName));
        hero.addView(avatar, centered(avatarSize));
        loadAvatar(call, avatar);
        startPulse(inner, outer);
        // 比外圈再大一点：呼吸放大时不被切掉
        LinearLayout.LayoutParams heroLp = new LinearLayout.LayoutParams(avatarSize + dp(128), avatarSize + dp(128));
        heroLp.topMargin = Math.round(getResources().getDisplayMetrics().heightPixels * 0.05f);
        heroLp.bottomMargin = dp(24);
        box.addView(hero, heroLp);

        TextView name = text(call.callerName.isEmpty() ? getString(R.string.call_someone) : call.callerName, 28, colors.ink);
        name.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        name.setMaxLines(1);
        name.setEllipsize(TextUtils.TruncateAt.END);
        box.addView(name);
        String invite = getString(CallPayload.VIDEO.equals(call.kind) ? R.string.call_invites_video : R.string.call_invites_voice);
        TextView kind = text(call.callerDepartment == null ? invite : call.callerDepartment + " · " + invite, 15, colors.slate);
        kind.setPadding(0, dp(8), 0, 0);
        box.addView(kind);

        // 中间留空，按钮压到底部
        box.addView(new View(this), new LinearLayout.LayoutParams(0, 0, 1f));

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER);
        View decline = roundButton(R.string.call_decline, R.drawable.ic_incoming_decline, colors.dangerSolid, colors.slate);
        decline.setOnClickListener(v -> {
            IncomingCall.declined(this, call.callId, call.conversationId, null);
            finish();
        });
        View accept = roundButton(R.string.call_accept,
            CallPayload.VIDEO.equals(call.kind) ? R.drawable.ic_incoming_video : R.drawable.ic_incoming_accept, colors.okSolid, colors.slate);
        accept.setOnClickListener(v -> accept(call));
        LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gap.setMarginEnd(dp(96));
        buttons.addView(decline, gap);
        buttons.addView(accept);
        box.addView(buttons, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return box;
    }

    /** 有头像照片就换上（用 App 里的登录状态去拿；拿不到就一直是名字头一个字） */
    private void loadAvatar(CallPayload call, ImageView avatar) {
        if (call.callerAvatarUrl == null) {
            return;
        }
        String origin;
        try {
            origin = CapConfig.loadDefault(this).getServerUrl();
        } catch (RuntimeException e) {
            return;
        }
        Avatars.loadFrom(this, origin, call.callerAvatarUrl, bitmap -> {
            if (bitmap != null && !isFinishing()) {
                RoundedBitmapDrawable round = RoundedBitmapDrawableFactory.create(getResources(), bitmap);
                round.setCircular(true);
                avatar.setImageDrawable(round);
            }
            return kotlin.Unit.INSTANCE;
        });
    }

    /** 两圈光一起慢慢变大变淡再回来（网页 incoming-pulse，2 秒一次）；系统关了动画时不动 */
    private void startPulse(View inner, View outer) {
        if (!ValueAnimator.areAnimatorsEnabled()) {
            return;
        }
        pulse = ValueAnimator.ofFloat(0f, 1f, 0f);
        pulse.setDuration(2000);
        pulse.setRepeatCount(ValueAnimator.INFINITE);
        pulse.addUpdateListener(a -> {
            float t = (float) a.getAnimatedValue();
            inner.setScaleX(1f + 0.04f * t);
            inner.setScaleY(1f + 0.04f * t);
            outer.setScaleX(1f + 0.05f * t);
            outer.setScaleY(1f + 0.05f * t);
            outer.setAlpha(1f - 0.35f * t);
        });
        pulse.start();
    }

    private View disc(int color) {
        View view = new View(this);
        GradientDrawable shape = new GradientDrawable();
        shape.setShape(GradientDrawable.OVAL);
        shape.setColor(color);
        view.setBackground(shape);
        return view;
    }

    private static FrameLayout.LayoutParams centered(int size) {
        return new FrameLayout.LayoutParams(size, size, Gravity.CENTER);
    }

    /** 圆形按钮（72dp，白色图标）下面一行字，和网页 incoming-call-round 一样 */
    private View roundButton(int label, int icon, int color, int labelColor) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        column.setContentDescription(getString(label));
        column.setClickable(true);
        column.setFocusable(true);

        ImageView disc = new ImageView(this);
        GradientDrawable shape = new GradientDrawable();
        shape.setShape(GradientDrawable.OVAL);
        shape.setColor(color);
        disc.setBackground(shape);
        Drawable glyph = ContextCompat.getDrawable(this, icon);
        disc.setImageDrawable(glyph);
        disc.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        int pad = dp(22);
        disc.setPadding(pad, pad, pad, pad);
        disc.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        column.addView(disc, new LinearLayout.LayoutParams(dp(72), dp(72)));

        TextView text = text(getString(label), 14, labelColor);
        text.setPadding(0, dp(8), 0, 0);
        text.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        column.addView(text, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        // 按下时整个按钮淡一点
        column.setOnTouchListener((v, e) -> {
            int action = e.getActionMasked();
            if (action == android.view.MotionEvent.ACTION_DOWN) {
                v.setAlpha(0.7f);
            } else if (action == android.view.MotionEvent.ACTION_UP || action == android.view.MotionEvent.ACTION_CANCEL) {
                v.setAlpha(1f);
            }
            return false;
        });
        return column;
    }

    private void accept(CallPayload call) {
        IncomingCall.cancel(this, call.callId);
        Runnable open = () -> {
            try {
                IncomingCall.accept(this, call).send();
            } catch (android.app.PendingIntent.CanceledException e) {
                // 通知被系统收回了：不管
            }
            finish();
        };
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        if (keyguard != null && keyguard.isKeyguardLocked() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    open.run();
                }
            });
        } else {
            open.run();
        }
    }

    private TextView text(String value, int sp, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTextColor(color);
        view.setGravity(Gravity.CENTER);
        view.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return view;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
