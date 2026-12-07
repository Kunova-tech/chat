package app.chat.mobile.call;

import android.app.KeyguardManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.ComponentActivity;
import app.chat.mobile.R;
import java.lang.ref.WeakReference;

/**
 * 锁屏或者手机在别的界面时的来电界面：亮屏、显示在锁屏上面，「接听」「拒绝」两个大按钮。30 秒没接自己关掉。
 * 接听时先要解锁（系统会让人输密码或指纹），再打开 App。
 */
public class IncomingCallActivity extends ComponentActivity {

    private static final int NIGHT = Color.parseColor("#0c1628");
    /** 正在显示的来电界面：取消来电（type=call_cancel）时收起它 */
    private static WeakReference<IncomingCallActivity> showing = new WeakReference<>(null);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = this::finish;
    private String callId;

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
        CallPayload call = new CallPayload(callId, conversationId, name == null ? "" : name, null, null,
            getIntent().getStringExtra(IncomingCall.EXTRA_URL));
        setContentView(build(call));
        handler.postDelayed(timeout, IncomingCall.RING_MILLIS);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(timeout);
        if (showing.get() == this) {
            showing = new WeakReference<>(null);
        }
        super.onDestroy();
    }

    private LinearLayout build(CallPayload call) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(NIGHT);
        int pad = dp(32);
        box.setPadding(pad, pad, pad, pad);

        TextView name = text(call.callerName, 28, Color.WHITE);
        box.addView(name);
        TextView label = text(getString(R.string.call_incoming), 16, Color.parseColor("#b8c0d6"));
        label.setPadding(0, dp(8), 0, dp(64));
        box.addView(label);

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER);
        Button decline = button(R.string.call_decline, Color.parseColor("#d64545"));
        decline.setOnClickListener(v -> {
            IncomingCall.declined(this, call.callId, call.conversationId, null);
            finish();
        });
        Button accept = button(R.string.call_accept, Color.parseColor("#2f9e62"));
        accept.setOnClickListener(v -> accept(call));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(140), dp(56));
        lp.setMargins(dp(12), 0, dp(12), 0);
        buttons.addView(decline, lp);
        buttons.addView(accept, new LinearLayout.LayoutParams(lp));
        box.addView(buttons);
        return box;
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

    private Button button(int res, int color) {
        Button button = new Button(this);
        button.setText(res);
        button.setAllCaps(false);
        button.setTextColor(Color.WHITE);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        button.setBackgroundTintList(ColorStateList.valueOf(color));
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
