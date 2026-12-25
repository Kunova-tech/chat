package app.chat.mobile.call.live

import android.Manifest
import android.app.PictureInPictureParams
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Rational
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.RoundedBitmapDrawableFactory
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.chat.mobile.R
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.track.VideoTrack
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import livekit.org.webrtc.RendererCommon

/**
 * 原生通话画面（ADR-0030）。排法和网页 CallView 一样：一对一对方大、自己右下角小画面；三人以上网格；有人共享屏幕时屏幕占主位置。
 * 底下一排：静音、摄像头、切换摄像头、听筒 / 扩音、挂断。右上角「缩小」变成画中画小窗（离开 App 时也自动变），
 * 可以一边看聊天一边通话；画中画关掉也不挂断，从聊天顶上的「通话中」或者通知栏回来。
 *
 * 连接在 CallSession 里，这里只画。单独一个任务（manifest 里 taskAffinity），画中画时聊天界面照常能用。
 */
class NativeCallActivity : ComponentActivity() {

    private lateinit var strings: Context
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private lateinit var root: FrameLayout
    private lateinit var stage: FrameLayout
    private lateinit var topBar: LinearLayout
    private lateinit var titleText: TextView
    private lateinit var statusText: TextView
    private lateinit var centerBox: LinearLayout
    private lateinit var centerText: TextView
    private lateinit var retryButton: TextView
    private lateinit var permissionText: TextView
    private lateinit var controls: LinearLayout
    private lateinit var micControl: Control
    private lateinit var camControl: Control
    private lateinit var switchControl: Control
    private lateinit var beautyControl: Control
    private lateinit var speakerControl: Control

    /** 每个人（和每个人共享的屏幕）一个画面格子，重用，免得视频一直重新接 */
    private val tiles = mutableMapOf<String, Tile>()
    private var topInset = 0
    private var bottomInset = 0
    private var inPip = false
    /** 点了谁放大（CallLayout.focus），null 是默认排法 */
    private var focused: String? = null
    private var last: CallSession.Ui? = null
    /** 这个画面是哪一通电话的 */
    private var callId: String? = null

    private val ended = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            finishAndRemoveTask()
        }
    }

    /** 权限框开着，还没点 */
    private var asking = false
    private val askPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answers ->
        asking = false
        // 空的：框还开着就按了主页键走开，没有回答
        if (answers.isEmpty()) CallSession.unanswered()
        reportPermissions()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val info = CallSession.ui.value.info
        if (info == null) {
            finish()
            return
        }
        callId = info.callId
        val config = Configuration(resources.configuration)
        config.setLocale(if (info.lang == "en") Locale.ENGLISH else Locale.SIMPLIFIED_CHINESE)
        strings = createConfigurationContext(config)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        setContentView(build())
        if (Build.VERSION.SDK_INT >= 31) {
            setPictureInPictureParams(pipParams())
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // 返回键：缩成小窗，不挂断（和网页一样，整屏的通话先缩小）
                if (!enterPip()) moveTaskToBack(true)
            }
        })
        ContextCompat.registerReceiver(this, ended, IntentFilter(CallSession.ACTION_ENDED), ContextCompat.RECEIVER_NOT_EXPORTED)

        scope.launch {
            CallSession.ui.collect { ui ->
                if (ui.info == null) {
                    finishAndRemoveTask()
                    return@collect
                }
                render(ui)
            }
        }
        // 「通话中 · 03:12」每秒走一下
        scope.launch {
            while (true) {
                delay(1000)
                last?.let { renderStatus(it) }
            }
        }
        // 权限框开着时画面重做了（改了字体大小、折叠屏换了一面）：框还在，等它的结果，不要再问
        asking = savedInstanceState?.getBoolean(ASKING) == true
        // 这通电话里已经不让用摄像头的，关了画面再打开不要又问一遍（问两次以后系统就不弹框了）
        if (!asking) requestMedia(info.video && !CallSession.ui.value.camDenied)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(ASKING, asking)
    }

    override fun onResume() {
        super.onResume()
        // 可能刚去手机设置里补了权限回来。权限框还开着时等它的结果，不然提示会先在框后面闪出来
        if (!asking) reportPermissions()
    }

    /** 分屏、浮窗里通话和手机设置并排开着：在旁边补了权限再点回通话，不会走 onResume */
    override fun onTopResumedActivityChanged(isTopResumedActivity: Boolean) {
        super.onTopResumedActivityChanged(isTopResumedActivity)
        if (isTopResumedActivity && !asking) reportPermissions()
    }

    override fun onDestroy() {
        // 权限框还开着就在「最近任务」里把通话划掉了，也是没有回答。改字体大小那种重做不算；画面关得慢，可能已经是下一通电话了
        if (asking && isFinishing && CallSession.ui.value.info?.callId == callId) CallSession.unanswered()
        scope.cancel()
        try {
            unregisterReceiver(ended)
        } catch (e: IllegalArgumentException) {
            // onCreate 里就 finish 了，没登记
        }
        tiles.values.forEach { it.release() }
        tiles.clear()
        super.onDestroy()
    }

    // ---------- 权限 ----------

    private fun requestMedia(video: Boolean) {
        val wanted = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (video) wanted.add(Manifest.permission.CAMERA)
        val missing = wanted.filter { !granted(it) }
        if (missing.isEmpty()) reportPermissions() else ask(missing)
    }

    /** 要权限。用户选过「不再询问」时系统不弹框，直接回「没给」，画面上那行字告诉他去设置里开 */
    private fun ask(permissions: List<String>) {
        if (asking) return
        asking = true
        askPermissions.launch(permissions.toTypedArray())
    }

    private fun reportPermissions() {
        CallSession.permissions(granted(Manifest.permission.RECORD_AUDIO), granted(Manifest.permission.CAMERA))
    }

    private fun granted(permission: String) = ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    // ---------- 画中画 ----------

    private fun pipParams(): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder().setAspectRatio(Rational(9, 16))
        if (Build.VERSION.SDK_INT >= 31) {
            // 离开 App（回桌面、切到聊天）时自动变成小窗
            builder.setAutoEnterEnabled(true)
        }
        return builder.build()
    }

    /** 变成画中画小窗；手机不支持或者用户在设置里关了返回 false */
    private fun enterPip(): Boolean {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return false
        return try {
            enterPictureInPictureMode(pipParams())
        } catch (e: IllegalStateException) {
            false
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // 安卓 12 以前没有自动进入：按 Home 时自己进。弹权限框也会走到这里，那时不缩
        if (Build.VERSION.SDK_INT < 31 && CallSession.active() && !asking) enterPip()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        inPip = isInPictureInPictureMode
        val chrome = if (inPip) View.GONE else View.VISIBLE
        topBar.visibility = chrome
        controls.visibility = chrome
        last?.let { render(it) }
    }

    // ---------- 界面 ----------

    private fun build(): View {
        root = FrameLayout(this)
        root.setBackgroundColor(NIGHT)
        stage = FrameLayout(this)
        root.addView(stage, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        stage.addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
            // 等这一轮排版完了再画：排版中途加进去的控件没量过尺寸，大小是 0，看不见也点不到
            if (r - l != or - ol || b - t != ob - ot) stage.post { last?.let { render(it) } }
        }

        // 顶上：会话名，下面「通话中 · 03:12 · 3 人在会里」；右边缩小
        topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Color.argb(150, 0, 0, 0), Color.TRANSPARENT))
        }
        val titles = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titleText = text("", 18, Color.WHITE).apply {
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        statusText = text("", 13, SOFT)
        titles.addView(titleText)
        titles.addView(statusText)
        topBar.addView(titles, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val minimize = iconButton(R.drawable.ic_call_minimize, strings.getString(R.string.ncall_minimize), Color.TRANSPARENT, 44, 24) {
            if (!enterPip()) moveTaskToBack(true)
        }
        topBar.addView(minimize)
        root.addView(topBar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))

        // 中间：正在连接 / 重新连接 / 连不上（重试）/ 等别人加入
        centerBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(20), dp(12), dp(20), dp(12))
            background = rounded(Color.argb(170, 12, 22, 40), dp(14))
        }
        centerText = text("", 15, Color.WHITE).apply { gravity = Gravity.CENTER }
        centerBox.addView(centerText)
        retryButton = text(strings.getString(R.string.ncall_retry), 15, Color.WHITE).apply {
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(20), dp(8), dp(20), dp(8))
            background = rounded(VIOLET, dp(18))
            setOnClickListener { CallSession.retry() }
        }
        centerBox.addView(retryButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(10)
            gravity = Gravity.CENTER_HORIZONTAL
        })
        root.addView(centerBox, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))

        // 底下：按钮一排，上面是权限提示
        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(Color.argb(170, 0, 0, 0), Color.TRANSPARENT))
        }
        permissionText = text(strings.getString(R.string.ncall_no_permission), 13, WARN).apply {
            setPadding(dp(20), dp(8), dp(20), dp(8))
            gravity = Gravity.CENTER
            visibility = View.GONE
        }
        bottom.addView(permissionText)
        controls = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(8), dp(12), dp(8), dp(16))
        }
        addControls()
        bottom.addView(controls)
        root.addView(bottom, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))

        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            topInset = bars.top
            bottomInset = bars.bottom
            topBar.setPadding(dp(20), topInset + dp(10), dp(8), dp(24))
            bottom.setPadding(0, dp(24), 0, bottomInset)
            last?.let { render(it) }
            WindowInsetsCompat.CONSUMED
        }
        return root
    }

    private fun render(ui: CallSession.Ui) {
        val previous = last
        last = ui
        val info = ui.info ?: return
        if (titleText.text != info.title) titleText.text = info.title
        renderStatus(ui)
        renderCenter(ui)
        permissionText.visibility = if (!inPip && (ui.micDenied || ui.camDenied)) View.VISIBLE else View.GONE
        if (ui.beautySlow && previous?.beautySlow != true) {
            Toast.makeText(this, strings.getString(R.string.ncall_beauty_slow), Toast.LENGTH_LONG).show()
        }
        renderControls(ui)
        renderStage(ui)
    }

    private fun renderStatus(ui: CallSession.Ui) {
        val seconds = if (ui.connectedAt > 0) (SystemClock.elapsedRealtime() - ui.connectedAt) / 1000 else 0
        val base = "${strings.getString(R.string.ncall_in_call)} · ${CallLayout.clock(seconds)}"
        val count = ui.people.size
        val status = if (count > 1) "$base · ${strings.getString(R.string.ncall_people_in, count)}" else base
        if (statusText.text != status) statusText.text = status
    }

    private fun renderCenter(ui: CallSession.Ui) {
        val alone = ui.state == CallSession.State.CONNECTED && ui.people.size <= 1 && !ui.peerSeen
        val message = when (ui.state) {
            CallSession.State.CONNECTING -> strings.getString(R.string.ncall_connecting)
            CallSession.State.RECONNECTING -> strings.getString(R.string.ncall_reconnecting)
            CallSession.State.FAILED -> strings.getString(R.string.ncall_failed)
            CallSession.State.CONNECTED -> if (ui.peerAway) strings.getString(R.string.ncall_peer_reconnecting) else if (alone) strings.getString(R.string.ncall_waiting) else null
        }
        centerBox.visibility = if (message == null || inPip) View.GONE else View.VISIBLE
        centerText.text = message ?: ""
        retryButton.visibility = if (ui.state == CallSession.State.FAILED) View.VISIBLE else View.GONE
    }

    /**
     * 底下一排按钮：只建一次，之后只换图标、名字、颜色。不要拆了重建：小窗回到全屏时会在排版中途重建，
     * 新按钮大小是 0，整排消失，连挂断都点不到（0.13.8 及以前）
     */
    private fun addControls() {
        // 没有权限时先要权限，给了 CallSession 自己会开
        micControl = Control { if (!CallSession.toggleMic()) ask(listOf(Manifest.permission.RECORD_AUDIO)) }
        camControl = Control { if (!CallSession.toggleCam()) ask(listOf(Manifest.permission.CAMERA)) }
        switchControl = Control { CallSession.switchCamera() }
        beautyControl = Control { CallSession.toggleBeauty() }
        speakerControl = Control { CallSession.toggleSpeaker() }
        val hangUp = Control { CallSession.hangUp() }
        hangUp.show(R.drawable.ic_call_hang_up, R.string.ncall_hang_up, on = false, enabled = true, danger = true)
        for (c in listOf(micControl, camControl, switchControl, beautyControl, speakerControl, hangUp)) controls.addView(c.view)
    }

    private fun renderControls(ui: CallSession.Ui) {
        val ready = ui.state == CallSession.State.CONNECTED
        // 名字都写在按钮下面（像手机打电话的界面）；「亮」的（浅紫方块）是：静音了、摄像头关着、美颜开着、扩音开着，和网页一样
        micControl.show(
            if (ui.micOn) R.drawable.ic_call_mic else R.drawable.ic_call_mic_off,
            if (ui.micOn) R.string.ncall_mute else R.string.ncall_unmute,
            !ui.micOn, ready,
        )
        camControl.show(
            if (ui.camOn) R.drawable.ic_call_video else R.drawable.ic_call_video_off,
            if (ui.camOn) R.string.ncall_camera_off else R.string.ncall_camera_on,
            !ui.camOn, ready,
        )
        switchControl.show(R.drawable.ic_call_switch_camera, R.string.ncall_switch_camera, false, ready && ui.camOn)
        // 美颜：开着时亮；摄像头关着时点不了
        beautyControl.show(R.drawable.ic_call_beauty, R.string.ncall_beauty, ui.beautyOn, ready && ui.camOn)
        speakerControl.show(
            when (ui.output) {
                CallOutput.HEADSET -> R.drawable.ic_call_headset
                CallOutput.SPEAKER -> R.drawable.ic_call_speaker
                CallOutput.EARPIECE -> R.drawable.ic_call_earpiece
            },
            when (ui.output) {
                CallOutput.HEADSET -> R.string.ncall_headset
                CallOutput.SPEAKER -> R.string.ncall_speaker
                CallOutput.EARPIECE -> R.string.ncall_earpiece
            },
            ui.output == CallOutput.SPEAKER, true,
        )
    }

    /**
     * 画面：按排法放格子，格子重用。
     *
     * 有人开始、停止说话都会走到这里，所以没变的东西不要再设：多设一次就让整个窗口重新排版一次。
     * 排版太勤画面会卡，而且 LiveKit 要等 2 秒没有排版才告诉服务器画面多大、看不看得见，一直排版就一直等不到，对方的视频停住或者糊
     */
    private fun renderStage(ui: CallSession.Ui) {
        val width = stage.width
        val height = stage.height
        if (width == 0 || height == 0) return
        val seats = ui.people.map { CallLayout.Seat(it.userId, it.isLocal, it.video != null, it.screen != null) }
        val natural = CallLayout.arrange(seats)
        val arrangement = CallLayout.focus(natural, focused)
        if (arrangement == natural) focused = null
        val videos = CallLayout.videoAllowed(seats)
        val byId = ui.people.associateBy { it.userId }
        val wanted = linkedMapOf<String, Pair<Rect, () -> Unit>>()

        fun place(key: String, rect: Rect, bind: (Tile) -> Unit) {
            wanted[key] = rect to { bind(tileFor(key)) }
        }
        fun personTile(id: String, rect: Rect, big: Boolean) {
            val p = byId[id] ?: return
            place(id, rect) { it.showPerson(p, videos.contains(id), big, rect.rounded) }
        }

        val pad = dp(8)
        val gap = dp(6)
        val top = if (inPip) 0 else topInset + dp(72)
        val bottom = if (inPip) height else height - bottomInset - dp(130)

        if (inPip) {
            // 小窗只放一个画面：共享的屏幕、对方，或者自己
            val one = arrangement.screen?.let { "screen:$it" } ?: arrangement.main ?: arrangement.grid.firstOrNull() ?: arrangement.pip
            if (one != null) {
                val full = Rect(0, 0, width, height, false)
                if (one.startsWith("screen:")) {
                    byId[one.removePrefix("screen:")]?.let { p -> place(one, full) { it.showScreen(p, strings) } }
                } else {
                    personTile(one, full, true)
                }
            }
        } else if (arrangement.screen != null) {
            val stripHeight = dp(96)
            val sharer = byId[arrangement.screen]
            if (sharer != null) {
                val rect = Rect(pad, top, width - pad, bottom - stripHeight - gap, true)
                place("screen:${sharer.userId}", rect) { it.showScreen(sharer, strings) }
            }
            var x = pad
            for (id in arrangement.grid) {
                if (x + stripHeight > width - pad) break
                personTile(id, Rect(x, bottom - stripHeight, x + stripHeight, bottom, true), false)
                x += stripHeight + gap
            }
        } else if (arrangement.main != null) {
            // 一对一：对方铺满整个屏幕（在顶栏和按钮后面），自己是右下角的小画面
            personTile(arrangement.main, Rect(0, 0, width, height, false), true)
        } else {
            val count = arrangement.grid.size
            val columns = CallLayout.gridColumns(count)
            val rows = (count + columns - 1) / maxOf(1, columns)
            val cellWidth = (width - pad * 2 - gap * (columns - 1)) / columns
            val areaHeight = bottom - top - (if (arrangement.pip != null) dp(150) else 0)
            val cellHeight = minOf((areaHeight - gap * (rows - 1)) / maxOf(1, rows), cellWidth * 4 / 3)
            val usedHeight = cellHeight * rows + gap * (rows - 1)
            val startY = top + maxOf(0, (areaHeight - usedHeight) / 2)
            arrangement.grid.forEachIndexed { i, id ->
                val row = i / columns
                val col = i % columns
                // 最后一行不满时居中
                val inRow = if (row == rows - 1) count - row * columns else columns
                val offset = (columns - inRow) * (cellWidth + gap) / 2
                val x = pad + offset + col * (cellWidth + gap)
                val y = startY + row * (cellHeight + gap)
                personTile(id, Rect(x, y, x + cellWidth, y + cellHeight, true), count <= 2)
            }
        }
        if (!inPip && arrangement.pip != null) {
            val w = dp(104)
            val h = dp(150)
            val right = width - dp(12)
            val bottomEdge = bottom - dp(8)
            personTile(arrangement.pip, Rect(right - w, bottomEdge - h, right, bottomEdge, true), false)
        }

        // 不要了的格子拿掉（先拿掉视频再拿掉控件）
        val gone = tiles.keys - wanted.keys
        for (key in gone) {
            tiles.remove(key)?.let {
                it.release()
                stage.removeView(it.view)
            }
        }
        // 按顺序放（后放的在上面：自己的小画面盖在大画面上）
        for ((key, entry) in wanted) {
            val (rect, bind) = entry
            val tile = tileFor(key)
            val lp = tile.view.layoutParams as? FrameLayout.LayoutParams ?: FrameLayout.LayoutParams(0, 0)
            if (lp.width != rect.width || lp.height != rect.height || lp.leftMargin != rect.left || lp.topMargin != rect.top) {
                lp.width = rect.width
                lp.height = rect.height
                lp.leftMargin = rect.left
                lp.topMargin = rect.top
                tile.view.layoutParams = lp
            }
            bind()
            // 点画面放大（小窗里不用）；共享的屏幕不能点
            if (!inPip && !key.startsWith("screen:")) {
                tile.view.setOnClickListener {
                    focused = CallLayout.tapped(natural, arrangement, key)
                    last?.let { ui -> renderStage(ui) }
                }
            } else {
                tile.view.setOnClickListener(null)
                tile.view.isClickable = false
            }
        }
        // 顺序变了才重新叠（顶栏、中间提示、按钮在 root 里排在 stage 后面，永远在画面上面）
        val order = wanted.keys.map { tileFor(it).view }
        if (order.indices.any { stage.getChildAt(it) !== order[it] }) order.forEach { it.bringToFront() }
    }

    private fun tileFor(key: String): Tile =
        tiles.getOrPut(key) {
            Tile(this).also { stage.addView(it.view, FrameLayout.LayoutParams(0, 0)) }
        }

    private data class Rect(val left: Int, val top: Int, val right: Int, val bottom: Int, val rounded: Boolean) {
        val width get() = right - left
        val height get() = bottom - top
    }

    // ---------- 小工具 ----------

    /** 底下的一个按钮：圆的，亮着时变成浅紫的圆角方块（和网页 calls.css 的 .call-control 一样），下面是名字。[show] 只改变了的 */
    private inner class Control(onClick: () -> Unit) {
        private val button = iconButton(R.drawable.ic_call_mic, "", Color.TRANSPARENT, 56, 26, onClick = onClick)
        // 读屏软件已经从按钮读到名字了，下面的字不再读一遍
        private val caption = text("", 12, CAPTION).apply {
            gravity = Gravity.CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            maxLines = 1
        }
        val view = LinearLayout(this@NativeCallActivity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            addView(button)
            addView(caption, LinearLayout.LayoutParams(dp(72), ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) })
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        private var shown: List<Any>? = null

        fun show(icon: Int, label: Int, on: Boolean, enabled: Boolean, danger: Boolean = false) {
            val next = listOf(icon, label, on, enabled, danger)
            if (next == shown) return
            shown = next
            button.setImageDrawable(tinted(icon, if (on && !danger) LIT_ICON else Color.WHITE))
            (button.background as GradientDrawable).apply {
                cornerRadius = dp(if (on && !danger) 16 else 28).toFloat()
                setColor(when {
                    danger -> DANGER
                    on -> LIT
                    else -> Color.argb(31, 255, 255, 255)
                })
            }
            val name = strings.getString(label)
            button.contentDescription = name
            button.isEnabled = enabled
            button.alpha = if (enabled) 1f else 0.4f
            caption.text = name
        }
    }

    private fun tinted(icon: Int, tint: Int) =
        ContextCompat.getDrawable(this, icon)?.mutate()?.apply { setTintList(ColorStateList.valueOf(tint)) }

    private fun iconButton(icon: Int, label: String, background: Int, sizeDp: Int, iconDp: Int, tint: Int = Color.WHITE, onClick: () -> Unit): ImageView {
        val view = ImageView(this)
        view.setImageDrawable(tinted(icon, tint))
        val padding = dp((sizeDp - iconDp) / 2)
        view.setPadding(padding, padding, padding, padding)
        view.background = GradientDrawable().apply {
            // 用圆角矩形画圆：亮着的按钮要变成圆角方块，椭圆改不了圆角
            cornerRadius = dp(sizeDp) / 2f
            setColor(background)
        }
        view.contentDescription = label
        view.setOnClickListener { onClick() }
        view.layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
        return view
    }

    private fun text(value: String, sp: Int, color: Int) = TextView(this).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp.toFloat())
        setTextColor(color)
    }

    private fun rounded(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius.toFloat()
    }

    private fun dp(value: Int): Int = Math.round(value * resources.displayMetrics.density)

    // ---------- 一个画面格子 ----------

    /** 一个人：视频（有画面时），没有就是头像；左下角名字（静音时带个图标）；说话时一圈紫色 */
    private class Tile(val activity: NativeCallActivity) {
        val view = FrameLayout(activity)
        private var renderer: TextureViewRenderer? = null
        private var track: VideoTrack? = null
        private val avatar = ImageView(activity)
        private val label = LinearLayout(activity)
        private val micOff = ImageView(activity)
        private val name = activity.text("", 13, Color.WHITE)
        private val dept = activity.text("", 12, SOFT)
        private var avatarKey: String? = null
        private var radius = -1
        private var scaling: Fit? = null
        /** 说话时的一圈紫色：一直挂着，只改透明度（换 foreground 会让整个窗口重新排版） */
        private val ring = GradientDrawable().apply {
            setStroke(activity.dp(3), VIOLET)
            alpha = 0
        }

        init {
            view.foreground = ring
            view.setBackgroundColor(TILE)
            view.clipToOutline = true
            val avatarSize = activity.dp(72)
            view.addView(avatar, FrameLayout.LayoutParams(avatarSize, avatarSize, Gravity.CENTER))
            label.orientation = LinearLayout.HORIZONTAL
            label.gravity = Gravity.CENTER_VERTICAL
            label.setPadding(activity.dp(8), activity.dp(3), activity.dp(8), activity.dp(3))
            label.background = activity.rounded(Color.argb(140, 0, 0, 0), activity.dp(10))
            ContextCompat.getDrawable(activity, R.drawable.ic_call_mic_off)?.mutate()?.let {
                it.setTintList(ColorStateList.valueOf(Color.WHITE))
                micOff.setImageDrawable(it)
            }
            label.addView(micOff, LinearLayout.LayoutParams(activity.dp(14), activity.dp(14)).apply { marginEnd = activity.dp(4) })
            name.maxLines = 1
            name.ellipsize = android.text.TextUtils.TruncateAt.END
            label.addView(name)
            dept.setPadding(activity.dp(6), 0, 0, 0)
            dept.maxLines = 1
            label.addView(dept)
            view.addView(label, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.START).apply {
                setMargins(activity.dp(8), 0, activity.dp(8), activity.dp(8))
            })
        }

        fun showPerson(p: CallSession.Person, allowVideo: Boolean, big: Boolean, roundedCorners: Boolean) {
            setCorners(if (roundedCorners) activity.dp(14) else 0)
            val shown = if (allowVideo) p.video else null
            attach(shown, mirror = p.isLocal && CallSession.frontCamera(), fit = if (big) Fit.AUTO else Fit.FILL)
            // 开着视频时也留在画面下面：第一帧到之前（对方网络慢、摄像头刚开）看到的是头像，不是一块空的
            avatar.visibility = View.VISIBLE
            val size = activity.dp(if (big) 96 else 56)
            (avatar.layoutParams as FrameLayout.LayoutParams).let {
                if (it.width != size) {
                    it.width = size
                    it.height = size
                    avatar.layoutParams = it
                }
            }
            val shownName = if (p.isLocal) activity.strings.getString(R.string.ncall_you) else p.name
            setText(name, shownName)
            setText(dept, if (p.isLocal) "" else p.dept ?: "")
            dept.visibility = if (dept.text.isNullOrEmpty()) View.GONE else View.VISIBLE
            micOff.visibility = if (p.micOn) View.GONE else View.VISIBLE
            view.contentDescription = if (p.micOn) shownName else "$shownName ${activity.strings.getString(R.string.ncall_muted)}"
            ring.alpha = if (p.speaking) 255 else 0
            setAvatar(p)
        }

        fun showScreen(p: CallSession.Person, strings: Context) {
            setCorners(activity.dp(14))
            attach(p.screen, mirror = false, fit = Fit.WHOLE)
            avatar.visibility = View.GONE
            micOff.visibility = View.GONE
            dept.visibility = View.GONE
            val who = if (p.isLocal) strings.getString(R.string.ncall_you) else p.name
            setText(name, strings.getString(R.string.ncall_screen_of, who))
            ring.alpha = 0
        }

        private fun setText(view: TextView, value: String) {
            if (view.text.toString() != value) view.text = value
        }

        private fun setCorners(px: Int) {
            if (px == radius) return
            radius = px
            ring.cornerRadius = px.toFloat()
            view.outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(v: View, outline: Outline) {
                    outline.setRoundRect(0, 0, v.width, v.height, px.toFloat())
                }
            }
            view.invalidateOutline()
        }

        /**
         * fit：FILL 铺满（裁掉多的）；WHOLE 完整显示（共享的屏幕）；AUTO 画面和框方向一样时铺满，不一样时完整显示
         * （电脑横着拍的放进手机竖屏的大画面，和网页 videoFit.ts 一样）
         */
        private fun attach(next: VideoTrack?, mirror: Boolean, fit: Fit) {
            if (next != null && renderer == null) {
                val r = TextureViewRenderer(activity)
                if (!CallSession.initRenderer(r)) return
                renderer = r
                scaling = null
                view.addView(r, view.indexOfChild(avatar) + 1, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            }
            val r = renderer ?: return
            r.setMirror(mirror)
            // setScalingType 每次都会重新排版，变了才设
            if (scaling != fit) {
                scaling = fit
                val fill = RendererCommon.ScalingType.SCALE_ASPECT_FILL
                val whole = RendererCommon.ScalingType.SCALE_ASPECT_FIT
                when (fit) {
                    Fit.FILL -> r.setScalingType(fill)
                    Fit.WHOLE -> r.setScalingType(whole)
                    // 前一个是画面和框方向一样时用的，后一个是方向不一样时用的
                    Fit.AUTO -> r.setScalingType(fill, whole)
                }
            }
            // 控件撑满框时画面总是被裁成框的比例（完整显示不起作用）：要完整显示时控件包住画面、居中，按画面比例量大小
            val size = if (fit == Fit.FILL) ViewGroup.LayoutParams.MATCH_PARENT else ViewGroup.LayoutParams.WRAP_CONTENT
            val lp = r.layoutParams as FrameLayout.LayoutParams
            if (lp.width != size) {
                lp.width = size
                lp.height = size
                lp.gravity = Gravity.CENTER
                r.layoutParams = lp
            }
            if (next !== track) {
                track?.removeRenderer(r)
                track = next
                next?.addRenderer(r)
            }
            r.visibility = if (next == null) View.GONE else View.VISIBLE
        }

        private fun setAvatar(p: CallSession.Person) {
            val key = "${p.userId}|${p.avatarUrl}|${p.name}"
            if (key == avatarKey) return
            avatarKey = key
            avatar.setImageDrawable(Avatars.initials(activity, p.userId, p.name.ifEmpty { "?" }))
            loadPhoto(key, p.avatarUrl ?: return, PHOTO_TRIES)
        }

        /** 拿照片；没拿到（刚进通话时网络正忙）过几秒再试，不然整通电话都只有一个字 */
        private fun loadPhoto(key: String, url: String, tries: Int) {
            Avatars.load(activity, url) { bitmap: Bitmap? ->
                if (avatarKey != key || activity.isDestroyed) return@load
                if (bitmap != null) {
                    avatar.setImageDrawable(RoundedBitmapDrawableFactory.create(activity.resources, bitmap).apply { isCircular = true })
                } else if (tries > 1) {
                    avatar.postDelayed({ if (avatarKey == key && !activity.isDestroyed) loadPhoto(key, url, tries - 1) }, PHOTO_RETRY_MS)
                }
            }
        }

        fun release() {
            val r = renderer ?: return
            // 挂断时房间在后台线程释放，视频可能已经先没了：拿不掉也不管
            try {
                track?.removeRenderer(r)
            } catch (e: Exception) {
                // 视频已经释放
            }
            track = null
            r.release()
            renderer = null
            scaling = null
        }
    }

    /** 画面怎么放进格子（见 Tile.attach） */
    private enum class Fit { FILL, WHOLE, AUTO }

    companion object {
        private const val ASKING = "asking"
        /** 头像照片没拿到：隔多久再试、一共试几次 */
        private const val PHOTO_RETRY_MS = 3000L
        private const val PHOTO_TRIES = 5
        private val NIGHT = Color.parseColor("#0c1628")
        private val TILE = Color.parseColor("#1c2846")
        private val VIOLET = Color.parseColor("#8a69e8")
        private val SOFT = Color.parseColor("#b8c0d6")
        private val WARN = Color.parseColor("#f2b65a")
        private val DANGER = Color.parseColor("#dc3a4c")
        /** 亮着的按钮：底和图标 */
        private val LIT = Color.parseColor("#3a2f63")
        private val LIT_ICON = Color.parseColor("#c9baff")
        private val CAPTION = Color.parseColor("#d5dae6")

        /** 打开（或回到）原生通话画面 */
        @JvmStatic
        fun open(context: Context) {
            context.startActivity(Intent(context, NativeCallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}
