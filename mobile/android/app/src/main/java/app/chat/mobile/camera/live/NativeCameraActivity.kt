package app.chat.mobile.camera.live

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.SurfaceTexture
import android.graphics.drawable.GradientDrawable
import android.media.MediaPlayer
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.MirrorMode
import androidx.camera.core.Preview
import androidx.camera.core.UseCase
import androidx.camera.core.UseCaseGroup
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.MediaStoreOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.chat.mobile.R
import app.chat.mobile.camera.CaptureRequest
import app.chat.mobile.camera.live.CameraRules.Mode
import app.chat.mobile.lock.AppLock
import java.io.File
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs

/**
 * App 自己的相机（0.11.0 起），照网页的相机弹窗（chat/CameraDialog.tsx）画，两边一起改：
 * 底部「视频 / 拍照 / 视频消息」三个模式（点字或左右滑换）；拍照点一下拍、按住录像（按着往上拉放大）；
 * 视频点一下开始、再点一下停（录着时按着快门往上拉放大，点一下不拖才停）；视频消息是正中一个圆。
 * 「1×」按钮、两指捏合放大（摄像头真变焦）；单击画面对焦，双击换前后摄像头；有闪光灯的显示闪光灯。
 * 拍好、录好整屏看一眼：「重拍 / 重录」或「发送」。前置摄像头拍的、录的都左右翻（和取景时看到的一样，CLAUDE.md 的规矩）。
 *
 * 照片、视频存进相册 DCIM/Chat（和以前用系统相机一样，原片留在手机里），视频消息先录到缓存，再裁成 480×480 存进相册。
 * 发送：把相册里的地址交回去（Intent data），视频消息另带 EXTRA_ROUND、EXTRA_DURATION。没发的（重拍、关掉）删掉。
 */
class NativeCameraActivity : ComponentActivity() {

    companion object {
        const val EXTRA_MODE = "mode"
        const val EXTRA_LANG = "lang"
        const val EXTRA_NOTE = "note"
        const val EXTRA_ROUND = "round"
        const val EXTRA_DURATION = "durationMs"

        fun intent(context: Context, mode: Mode, lang: String, note: Boolean): Intent =
            Intent(context, NativeCameraActivity::class.java)
                .putExtra(EXTRA_MODE, mode.name)
                .putExtra(EXTRA_LANG, lang)
                .putExtra(EXTRA_NOTE, note)
    }

    private lateinit var strings: Context
    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private fun dp(v: Float) = (v * density).toInt()

    // ---- 状态 ----
    private var mode = Mode.PHOTO
    private var noteAvailable = true
    private var front = false
    private var provider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private var imageCapture: ImageCapture? = null
    private var videoCapture: VideoCapture<Recorder>? = null
    private var recording: Recording? = null
    /** 录着：tap 点一下开始的，hold 拍照模式按住的 */
    private var recordingHow: String? = null
    private var recordStartedAt = 0L
    private var elapsedMs = 0L
    private var noteRaw: File? = null
    private var zoom = 1f
    private var zoomMin = 1f
    private var zoomMax = 1f
    private var torchOn = false
    private var hasMic = false
    private var busy = false
    /** 拍好、录好的：在相册里的地址，视频消息的时长 */
    private var taken: Uri? = null
    private var takenVideo = false
    private var takenNoteMs = 0L

    // ---- 画面 ----
    private lateinit var root: FrameLayout
    private lateinit var stage: FrameLayout
    private lateinit var lens: FrameLayout
    private lateinit var previewView: PreviewView
    private lateinit var noteRing: NoteRingView
    private lateinit var focusRing: FocusRingView
    private lateinit var top: FrameLayout
    private lateinit var closeBtn: ImageButton
    private lateinit var torchBtn: ImageButton
    private lateinit var timer: TextView
    private lateinit var zoomPill: TextView
    private lateinit var notice: TextView
    private lateinit var bottom: LinearLayout
    private lateinit var hint: TextView
    private lateinit var presetBtn: TextView
    private lateinit var galleryBtn: ImageButton
    private lateinit var shutter: ShutterView
    private lateinit var switchBtn: ImageButton
    private lateinit var modesRow: LinearLayout
    private val modeLabels = HashMap<Mode, TextView>()
    private lateinit var problemBox: LinearLayout
    private lateinit var problemText: TextView
    private lateinit var problemBtn: TextView
    private lateinit var review: FrameLayout
    private lateinit var reviewPhoto: ImageView
    private lateinit var reviewVideo: TextureView
    private lateinit var reviewSound: TextView
    private lateinit var retakeBtn: TextView
    private var player: MediaPlayer? = null
    private var reviewMuted = true

    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        hasMic = granted[Manifest.permission.RECORD_AUDIO] == true || hasPermission(Manifest.permission.RECORD_AUDIO)
        if (hasPermission(Manifest.permission.CAMERA)) startCamera() else showDenied()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val lang = intent.getStringExtra(EXTRA_LANG) ?: "zh"
        val config = Configuration(resources.configuration)
        config.setLocale(if (lang == "en") Locale.ENGLISH else Locale.SIMPLIFIED_CHINESE)
        strings = createConfigurationContext(config)
        mode = runCatching { Mode.valueOf(intent.getStringExtra(EXTRA_MODE) ?: "PHOTO") }.getOrDefault(Mode.PHOTO)
        noteAvailable = intent.getBooleanExtra(EXTRA_NOTE, false)
        if (mode == Mode.NOTE && !noteAvailable) mode = Mode.VIDEO
        // 视频消息默认前置（录自己），拍照、录像默认后置
        front = mode == Mode.NOTE

        if (AppLock(this).enabled()) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        setContentView(build())
        applyMode()
        askPermissions()
    }

    override fun onDestroy() {
        super.onDestroy()
        main.removeCallbacksAndMessages(null)
        recording?.stop()
        recording = null
        releasePlayer()
    }

    @Deprecated("返回键：看一眼时回到取景（等于重拍），取景时关掉")
    override fun onBackPressed() {
        if (taken != null) retake() else cancel()
    }

    private fun t(id: Int) = strings.getString(id)
    private fun hasPermission(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    // =====================================================================
    // 画面
    // =====================================================================

    @SuppressLint("ClickableViewAccessibility")
    private fun build(): View {
        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        // 取景：平时铺满；视频消息模式是正中一个圆
        stage = FrameLayout(this)
        root.addView(stage, FrameLayout.LayoutParams(-1, -1))
        lens = FrameLayout(this)
        previewView = PreviewView(this).apply {
            // TextureView 才剪得成圆
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
        lens.addView(previewView, FrameLayout.LayoutParams(-1, -1))
        stage.addView(lens, FrameLayout.LayoutParams(-1, -1))
        noteRing = NoteRingView(this)
        stage.addView(noteRing, FrameLayout.LayoutParams(0, 0))
        focusRing = FocusRingView(this).apply { visibility = View.GONE }
        root.addView(focusRing, FrameLayout.LayoutParams(dp(72f), dp(72f)))
        stage.setOnTouchListener(StageTouch())

        // 上面一排：左上关闭、正中红色计时（录着时）、右上闪光灯
        top = FrameLayout(this)
        closeBtn = roundButton(R.drawable.ic_sheet_close, t(R.string.cam_close)) { cancel() }
        top.addView(closeBtn, FrameLayout.LayoutParams(dp(44f), dp(44f), Gravity.START or Gravity.CENTER_VERTICAL))
        timer = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 15f
            setPadding(dp(12f), dp(4f), dp(12f), dp(4f))
            background = pill(CamColors.RED)
            visibility = View.GONE
        }
        top.addView(timer, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        torchBtn = roundButton(R.drawable.ic_cam_flash_off, t(R.string.cam_torch)) { toggleTorch() }
        torchBtn.visibility = View.GONE
        top.addView(torchBtn, FrameLayout.LayoutParams(dp(44f), dp(44f), Gravity.END or Gravity.CENTER_VERTICAL))
        root.addView(top, FrameLayout.LayoutParams(-1, dp(56f), Gravity.TOP))

        zoomPill = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 13f
            setPadding(dp(10f), dp(3f), dp(10f), dp(3f))
            background = pill(CamColors.GLASS)
            visibility = View.GONE
        }
        root.addView(zoomPill, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL))
        notice = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(dp(12f), dp(5f), dp(12f), dp(5f))
            background = pill(CamColors.GLASS)
            visibility = View.GONE
        }
        root.addView(notice, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL))

        // 下面：提示、「1×」、相册 / 快门 / 换摄像头、模式
        bottom = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        hint = TextView(this).apply {
            setTextColor(0xCCFFFFFF.toInt())
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(dp(16f), 0, dp(16f), dp(8f))
        }
        bottom.addView(hint, LinearLayout.LayoutParams(-1, -2))
        presetBtn = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 13f
            gravity = Gravity.CENTER
            background = pill(CamColors.GLASS)
            visibility = View.INVISIBLE
            setOnTouchListener(PresetTouch())
        }
        bottom.addView(presetBtn, LinearLayout.LayoutParams(dp(44f), dp(32f)).apply { bottomMargin = dp(10f) })

        val controls = FrameLayout(this)
        galleryBtn = roundButton(R.drawable.ic_sheet_gallery, t(R.string.cam_gallery)) { cancel() }
        controls.addView(galleryBtn, FrameLayout.LayoutParams(dp(48f), dp(48f), Gravity.START or Gravity.CENTER_VERTICAL).apply { marginStart = dp(32f) })
        shutter = ShutterView(this).apply { setOnTouchListener(ShutterTouch()) }
        controls.addView(shutter, FrameLayout.LayoutParams(dp(78f), dp(78f), Gravity.CENTER))
        switchBtn = roundButton(R.drawable.ic_call_switch_camera, t(R.string.cam_switch)) { switchCamera() }
        controls.addView(switchBtn, FrameLayout.LayoutParams(dp(48f), dp(48f), Gravity.END or Gravity.CENTER_VERTICAL).apply { marginEnd = dp(32f) })
        bottom.addView(controls, LinearLayout.LayoutParams(-1, dp(86f)))

        modesRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(0, dp(10f), 0, dp(14f))
        }
        val modes = if (noteAvailable) Mode.values().toList() else listOf(Mode.VIDEO, Mode.PHOTO)
        for (m in modes) {
            val label = TextView(this).apply {
                text = t(when (m) { Mode.VIDEO -> R.string.cam_mode_video; Mode.PHOTO -> R.string.cam_mode_photo; Mode.NOTE -> R.string.cam_mode_note })
                textSize = 14f
                setPadding(dp(12f), dp(6f), dp(12f), dp(6f))
                setOnClickListener { chooseMode(m) }
            }
            modeLabels[m] = label
            modesRow.addView(label)
        }
        bottom.addView(modesRow, LinearLayout.LayoutParams(-1, -2))
        root.addView(bottom, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))

        // 没有权限、摄像头打不开
        problemBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32f), 0, dp(32f), 0)
            visibility = View.GONE
        }
        problemText = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
        }
        problemBox.addView(problemText)
        problemBtn = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(dp(20f), dp(10f), dp(20f), dp(10f))
            background = pill(CamColors.VIOLET)
        }
        problemBox.addView(problemBtn, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(16f) })
        root.addView(problemBox, FrameLayout.LayoutParams(-1, -1))

        // 拍好、录好：整屏看一眼
        review = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }
        reviewPhoto = ImageView(this).apply { scaleType = ImageView.ScaleType.FIT_CENTER }
        review.addView(reviewPhoto, FrameLayout.LayoutParams(-1, -1))
        reviewVideo = TextureView(this).apply { visibility = View.GONE }
        reviewVideo.setOnClickListener { toggleReviewSound() }
        review.addView(reviewVideo, FrameLayout.LayoutParams(-1, -1))
        reviewSound = TextView(this).apply {
            text = t(R.string.cam_tap_sound)
            setTextColor(Color.WHITE)
            textSize = 12f
            setPadding(dp(10f), dp(3f), dp(10f), dp(3f))
            background = pill(0x8C0A0E1C.toInt())
            visibility = View.GONE
        }
        review.addView(reviewSound, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        val bar = FrameLayout(this)
        retakeBtn = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 15f
            setPadding(dp(18f), dp(10f), dp(18f), dp(10f))
            background = pill(CamColors.GLASS)
            setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_cam_repeat, 0, 0, 0)
            compoundDrawablePadding = dp(6f)
            setOnClickListener { retake() }
        }
        bar.addView(retakeBtn, FrameLayout.LayoutParams(-2, -2, Gravity.START or Gravity.CENTER_VERTICAL).apply { marginStart = dp(20f) })
        val sendBtn = TextView(this).apply {
            text = t(R.string.cam_send)
            setTextColor(Color.WHITE)
            textSize = 15f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setPadding(dp(22f), dp(10f), dp(22f), dp(10f))
            background = pill(CamColors.VIOLET)
            setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, R.drawable.ic_sheet_send, 0)
            compoundDrawablePadding = dp(6f)
            setOnClickListener { send() }
        }
        bar.addView(sendBtn, FrameLayout.LayoutParams(-2, -2, Gravity.END or Gravity.CENTER_VERTICAL).apply { marginEnd = dp(20f) })
        review.addView(bar, FrameLayout.LayoutParams(-1, dp(72f), Gravity.BOTTOM))
        root.addView(review, FrameLayout.LayoutParams(-1, -1))

        // 让开状态栏、导航条
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            (top.layoutParams as FrameLayout.LayoutParams).topMargin = bars.top + dp(4f)
            top.setPadding(dp(12f), 0, dp(12f), 0)
            (zoomPill.layoutParams as FrameLayout.LayoutParams).topMargin = bars.top + dp(64f)
            (notice.layoutParams as FrameLayout.LayoutParams).topMargin = bars.top + dp(100f)
            bottom.setPadding(0, 0, 0, bars.bottom)
            (bar.layoutParams as FrameLayout.LayoutParams).bottomMargin = bars.bottom + dp(8f)
            root.requestLayout()
            insets
        }
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> layoutLens() }
        return root
    }

    private fun pill(color: Int) = GradientDrawable().apply {
        cornerRadius = 999f * density
        setColor(color)
    }

    private fun roundButton(icon: Int, label: String, onClick: () -> Unit) = ImageButton(this).apply {
        setImageResource(icon)
        setColorFilter(Color.WHITE)
        contentDescription = label
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(CamColors.GLASS) }
        scaleType = ImageView.ScaleType.CENTER
        setOnClickListener { onClick() }
    }

    /** 视频消息模式：取景剪成正中一个圆（和网页一样：宽的 72%、高的 62%、最多 420dp，偏上一点）；别的模式铺满 */
    private fun layoutLens() {
        val w = root.width
        val h = root.height
        if (w == 0 || h == 0) return
        val lp = lens.layoutParams as FrameLayout.LayoutParams
        val ring = noteRing.layoutParams as FrameLayout.LayoutParams
        if (mode == Mode.NOTE) {
            val size = minOf((w * 0.72f).toInt(), (h * 0.62f).toInt(), dp(420f))
            val top = (h - dp(120f) - size) / 2
            if (lp.width != size || lp.topMargin != top) {
                lp.width = size; lp.height = size; lp.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL; lp.topMargin = top
                val pad = dp(10f)
                ring.width = size + 2 * pad; ring.height = size + 2 * pad
                ring.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL; ring.topMargin = top - pad
                lens.layoutParams = lp
                noteRing.layoutParams = ring
            }
            lens.outlineProvider = OvalOutline
            lens.clipToOutline = true
            noteRing.visibility = View.VISIBLE
        } else {
            if (lp.width != -1) {
                lp.width = -1; lp.height = -1; lp.topMargin = 0
                lens.layoutParams = lp
            }
            lens.clipToOutline = false
            noteRing.visibility = View.GONE
        }
    }

    /** 按模式、录没录着改界面（快门颜色、提示、谁显示） */
    private fun render() {
        val rec = recording != null
        shutter.mode = mode
        shutter.recording = rec
        shutter.contentDescription = t(if (rec) R.string.cam_shutter_stop else if (mode == Mode.PHOTO) R.string.cam_shutter_photo else R.string.cam_shutter_start)
        hint.text = t(when (mode) { Mode.PHOTO -> R.string.cam_hint_photo; Mode.VIDEO -> R.string.cam_hint_video; Mode.NOTE -> R.string.cam_hint_note })
        // 录着时不写提示、不换模式、只留换摄像头以外的都藏起来（像 WhatsApp）
        hint.visibility = if (rec) View.INVISIBLE else View.VISIBLE
        modesRow.visibility = if (rec) View.INVISIBLE else View.VISIBLE
        galleryBtn.visibility = if (rec) View.INVISIBLE else View.VISIBLE
        closeBtn.visibility = if (rec) View.INVISIBLE else View.VISIBLE
        switchBtn.isEnabled = !rec
        switchBtn.alpha = if (rec) 0.4f else 1f
        timer.visibility = if (rec) View.VISIBLE else View.GONE
        presetBtn.visibility = if (zoomMax > zoomMin + 0.01f) View.VISIBLE else View.INVISIBLE
        presetBtn.text = CameraRules.zoomLabel(zoom)
        torchBtn.visibility = if (camera?.cameraInfo?.hasFlashUnit() == true && !rec) View.VISIBLE else View.GONE
        torchBtn.setImageResource(if (torchOn) R.drawable.ic_cam_flash else R.drawable.ic_cam_flash_off)
        for ((m, label) in modeLabels) {
            label.setTextColor(if (m == mode) Color.WHITE else 0x99FFFFFF.toInt())
            label.setTypeface(null, if (m == mode) android.graphics.Typeface.BOLD else android.graphics.Typeface.NORMAL)
            label.background = if (m == mode) pill(0x33FFFFFF) else null
        }
    }

    private fun applyMode() {
        layoutLens()
        root.post { layoutLens() }
        render()
    }

    private fun chooseMode(m: Mode) {
        if (m == mode || recording != null || taken != null || busy) return
        val wasNote = mode == Mode.NOTE
        mode = m
        // 视频消息录的是自己：换进来时换成前置
        if (m == Mode.NOTE && !front) front = true
        applyMode()
        if (wasNote != (m == Mode.NOTE)) {
            // 取景框的形状变了（全屏 ↔ 圆）：排好以后重新绑定，拍的、录的按新的框剪
            previewView.post { bindCamera() }
        } else {
            applyTorch()
        }
    }

    // =====================================================================
    // 摄像头
    // =====================================================================

    private fun askPermissions() {
        val need = mutableListOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO).filter { !hasPermission(it) }
        hasMic = hasPermission(Manifest.permission.RECORD_AUDIO)
        if (need.isEmpty()) startCamera() else permissions.launch(need.toTypedArray())
    }

    private fun showDenied() {
        problemBox.visibility = View.VISIBLE
        problemText.text = t(R.string.cam_denied)
        // 拒绝过、系统不再问：只能去设置；还能问就再问一次
        val blocked = !ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.CAMERA)
        problemBtn.text = t(if (blocked) R.string.cam_open_settings else R.string.cam_try_again)
        problemBtn.setOnClickListener {
            if (blocked) {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            } else {
                problemBox.visibility = View.GONE
                askPermissions()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // 从设置回来、开了权限：接着开摄像头
        if (problemBox.visibility == View.VISIBLE && hasPermission(Manifest.permission.CAMERA)) {
            problemBox.visibility = View.GONE
            hasMic = hasPermission(Manifest.permission.RECORD_AUDIO)
            startCamera()
        }
    }

    private fun startCamera() {
        if (!hasMic) flash(t(R.string.cam_no_mic))
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            provider = runCatching { future.get() }.getOrNull()
            if (provider == null) showFailed() else previewView.post { bindCamera() }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun showFailed() {
        problemBox.visibility = View.VISIBLE
        problemText.text = t(R.string.cam_failed)
        problemBtn.text = t(R.string.cam_try_again)
        problemBtn.setOnClickListener {
            problemBox.visibility = View.GONE
            startCamera()
        }
    }

    /** 绑定预览、拍照、录像。1080p 绑不上的手机退到 720p、再退到 480p */
    private fun bindCamera() {
        val p = provider ?: return
        val selector = if (front && p.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)) CameraSelector.DEFAULT_FRONT_CAMERA
            else if (!front && p.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA
            else if (p.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA.also { front = false }
            else CameraSelector.DEFAULT_FRONT_CAMERA.also { front = true }
        val preview = Preview.Builder().build().also { it.surfaceProvider = previewView.surfaceProvider }
        val image = ImageCapture.Builder()
            .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
            .setFlashMode(ImageCapture.FLASH_MODE_OFF)
            .build()
        for (quality in listOf(Quality.FHD, Quality.HD, Quality.SD)) {
            val recorder = Recorder.Builder()
                .setQualitySelector(QualitySelector.from(quality, FallbackStrategy.lowerQualityOrHigherThan(Quality.SD)))
                .build()
            // 前置摄像头录的左右翻，和取景时看到的一样
            val video = VideoCapture.Builder(recorder).setMirrorMode(MirrorMode.MIRROR_MODE_ON_FRONT_ONLY).build()
            try {
                p.unbindAll()
                camera = p.bindToLifecycle(this, selector, group(preview, image, video))
                imageCapture = image
                videoCapture = video
                break
            } catch (e: Exception) {
                camera = null
            }
        }
        if (camera == null) {
            // 三个一起绑不上：至少能拍照
            try {
                p.unbindAll()
                camera = p.bindToLifecycle(this, selector, group(preview, image))
                imageCapture = image
                videoCapture = null
            } catch (e: Exception) {
                showFailed()
                return
            }
        }
        val state = camera?.cameraInfo?.zoomState?.value
        zoomMin = state?.minZoomRatio ?: 1f
        zoomMax = minOf(state?.maxZoomRatio ?: 1f, 8f)
        zoom = CameraRules.clamp(1f, zoomMin, zoomMax)
        camera?.cameraControl?.setZoomRatio(zoom)
        torchOn = false
        applyTorch()
        render()
    }

    /**
     * 拍的、录的按取景框剪（ViewPort）：全屏取景剪成屏幕的比例，视频消息剪成正中的正方形。看到哪块就存哪块（CLAUDE.md 的规矩）
     */
    private fun group(vararg cases: UseCase): UseCaseGroup {
        val builder = UseCaseGroup.Builder()
        previewView.viewPort?.let { builder.setViewPort(it) }
        cases.forEach { builder.addUseCase(it) }
        return builder.build()
    }

    private fun switchCamera() {
        if (recording != null || taken != null || busy) return
        front = !front
        bindCamera()
    }

    private fun setZoom(value: Float, showPill: Boolean = true) {
        val z = CameraRules.clamp(value, zoomMin, zoomMax)
        if (abs(z - zoom) < 0.001f) return
        zoom = z
        camera?.cameraControl?.setZoomRatio(z)
        presetBtn.text = CameraRules.zoomLabel(z)
        if (showPill) {
            zoomPill.text = CameraRules.zoomLabel(z)
            zoomPill.visibility = View.VISIBLE
            main.removeCallbacks(hidePill)
            main.postDelayed(hidePill, 1500)
        }
    }

    private val hidePill = Runnable { zoomPill.visibility = View.GONE }

    private fun toggleTorch() {
        torchOn = !torchOn
        applyTorch()
        render()
    }

    /** 拍照模式：闪光（拍的时候闪一下）；录像：补光灯一直亮 */
    private fun applyTorch() {
        val cam = camera ?: return
        if (!cam.cameraInfo.hasFlashUnit()) return
        imageCapture?.flashMode = if (torchOn && mode == Mode.PHOTO) ImageCapture.FLASH_MODE_ON else ImageCapture.FLASH_MODE_OFF
        cam.cameraControl.enableTorch(torchOn && mode != Mode.PHOTO)
    }

    /** 点画面对焦（曝光一起对），画个黄框 */
    private fun focusAt(x: Float, y: Float) {
        val cam = camera ?: return
        val loc = IntArray(2)
        previewView.getLocationOnScreen(loc)
        val rootLoc = IntArray(2)
        root.getLocationOnScreen(rootLoc)
        val px = x - (loc[0] - rootLoc[0])
        val py = y - (loc[1] - rootLoc[1])
        if (px < 0 || py < 0 || px > previewView.width || py > previewView.height) return
        val point = previewView.meteringPointFactory.createPoint(px, py)
        val action = FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE)
            .setAutoCancelDuration(4, java.util.concurrent.TimeUnit.SECONDS)
            .build()
        cam.cameraControl.startFocusAndMetering(action)
        val size = dp(72f)
        val lp = focusRing.layoutParams as FrameLayout.LayoutParams
        lp.leftMargin = (x - size / 2).toInt()
        lp.topMargin = (y - size / 2).toInt()
        focusRing.layoutParams = lp
        focusRing.visibility = View.VISIBLE
        focusRing.alpha = 0f
        focusRing.scaleX = 1.35f
        focusRing.scaleY = 1.35f
        focusRing.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(180).withEndAction {
            focusRing.animate().alpha(0f).setStartDelay(800).setDuration(220).withEndAction { focusRing.visibility = View.GONE }
        }
    }

    private fun flash(message: String) {
        notice.text = message
        notice.visibility = View.VISIBLE
        main.removeCallbacks(hideNotice)
        main.postDelayed(hideNotice, 2600)
    }

    private val hideNotice = Runnable { notice.visibility = View.GONE }

    // =====================================================================
    // 拍照、录像
    // =====================================================================

    private fun contentValues(video: Boolean, name: String) = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, name)
        put(MediaStore.MediaColumns.MIME_TYPE, if (video) "video/mp4" else "image/jpeg")
        put(MediaStore.MediaColumns.RELATIVE_PATH, CaptureRequest.RELATIVE_PATH)
    }

    private fun stamp(kind: CaptureRequest.Kind) = CaptureRequest.fileName(kind, System.currentTimeMillis(), TimeZone.getDefault())

    private fun takePhoto() {
        val capture = imageCapture ?: return
        if (busy) return
        busy = true
        val values = contentValues(false, stamp(CaptureRequest.Kind.PHOTO))
        // 前置摄像头：照片左右翻（和取景时一样）
        val meta = ImageCapture.Metadata().apply { isReversedHorizontal = front }
        val options = ImageCapture.OutputFileOptions.Builder(contentResolver, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
            .setMetadata(meta)
            .build()
        // 快门闪一下
        stage.animate().alpha(0.3f).setDuration(60).withEndAction { stage.animate().alpha(1f).setDuration(120) }
        capture.takePicture(options, ContextCompat.getMainExecutor(this), object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                busy = false
                val uri = output.savedUri ?: return
                showReview(uri, video = false, noteMs = 0)
            }

            override fun onError(e: ImageCaptureException) {
                busy = false
                flash(t(R.string.cam_failed))
            }
        })
    }

    @SuppressLint("MissingPermission")
    private fun startRecording(how: String) {
        val capture = videoCapture ?: return
        if (recording != null || busy) return
        val note = mode == Mode.NOTE
        val pending = if (note) {
            val raw = File(cacheDir, "round-raw-${System.currentTimeMillis()}.mp4")
            noteRaw = raw
            capture.output.prepareRecording(this, FileOutputOptions.Builder(raw).build())
        } else {
            val values = contentValues(true, stamp(CaptureRequest.Kind.VIDEO))
            capture.output.prepareRecording(this,
                MediaStoreOutputOptions.Builder(contentResolver, MediaStore.Video.Media.EXTERNAL_CONTENT_URI).setContentValues(values).build())
        }
        if (hasMic) pending.withAudioEnabled()
        recordingHow = how
        elapsedMs = 0
        recordStartedAt = System.currentTimeMillis()
        recording = pending.start(ContextCompat.getMainExecutor(this)) { event -> onRecordEvent(event, note) }
        timer.text = CameraRules.clock(0)
        render()
        main.post(tick)
    }

    private val tick = object : Runnable {
        override fun run() {
            if (recording == null) return
            val ms = elapsedMs.coerceAtLeast(System.currentTimeMillis() - recordStartedAt - 150)
            timer.text = CameraRules.clock(ms)
            val p = CameraRules.progress(ms, mode)
            shutter.progress = p
            if (mode == Mode.NOTE) noteRing.progress = p
            if (ms >= CameraRules.maxMs(mode)) {
                stopRecording()
                return
            }
            main.postDelayed(this, 200)
        }
    }

    private fun onRecordEvent(event: VideoRecordEvent, note: Boolean) {
        elapsedMs = event.recordingStats.recordedDurationNanos / 1_000_000
        if (event !is VideoRecordEvent.Finalize) return
        val ms = elapsedMs
        recording = null
        recordingHow = null
        shutter.progress = 0f
        noteRing.progress = 0f
        render()
        if (event.hasError() && event.error != VideoRecordEvent.Finalize.ERROR_DURATION_LIMIT_REACHED
            && event.error != VideoRecordEvent.Finalize.ERROR_FILE_SIZE_LIMIT_REACHED) {
            if (!note) event.outputResults.outputUri.takeIf { it != Uri.EMPTY }?.let { delete(it) }
            noteRaw?.delete()
            flash(t(R.string.cam_failed))
            return
        }
        if (note) {
            val raw = noteRaw ?: return
            if (!CameraRules.noteLongEnough(ms)) {
                raw.delete()
                flash(t(R.string.cam_too_short))
                return
            }
            busy = true
            flash(t(R.string.cam_saving))
            NoteMaker.make(this, raw) { uri ->
                busy = false
                raw.delete()
                if (uri == null) flash(t(R.string.cam_failed)) else showReview(uri, video = true, noteMs = ms)
            }
        } else {
            val uri = event.outputResults.outputUri
            if (uri != Uri.EMPTY) showReview(uri, video = true, noteMs = 0)
        }
    }

    private fun stopRecording() {
        main.removeCallbacks(tick)
        recording?.stop()
    }

    // =====================================================================
    // 看一眼、发送
    // =====================================================================

    private fun showReview(uri: Uri, video: Boolean, noteMs: Long) {
        taken = uri
        takenVideo = video
        takenNoteMs = noteMs
        review.visibility = View.VISIBLE
        retakeBtn.text = t(if (video) R.string.cam_rerecord else R.string.cam_retake)
        if (!video) {
            reviewVideo.visibility = View.GONE
            reviewSound.visibility = View.GONE
            reviewPhoto.visibility = View.VISIBLE
            reviewPhoto.setImageBitmap(loadPreview(uri))
            return
        }
        reviewPhoto.visibility = View.GONE
        reviewVideo.visibility = View.VISIBLE
        val lp = reviewVideo.layoutParams as FrameLayout.LayoutParams
        if (noteMs > 0) {
            // 视频消息：在圆里循环放（先静音），点一下从头带声音放
            // 和取景的圆一样大、一样的位置
            val lens = lens.layoutParams as FrameLayout.LayoutParams
            lp.width = lens.width; lp.height = lens.height
            lp.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL; lp.topMargin = lens.topMargin
            reviewVideo.outlineProvider = OvalOutline
            reviewVideo.clipToOutline = true
            reviewSound.visibility = View.VISIBLE
        } else {
            lp.width = -1; lp.height = -1; lp.gravity = Gravity.CENTER
            reviewVideo.clipToOutline = false
            reviewSound.visibility = View.GONE
        }
        reviewVideo.layoutParams = lp
        reviewMuted = noteMs > 0
        play(uri)
    }

    private fun loadPreview(uri: Uri): Bitmap? = runCatching {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver, uri)) { decoder, info, _ ->
            // 看一眼用不着全尺寸：缩到屏幕大小，省内存
            val scale = maxOf(1, maxOf(info.size.width, info.size.height) / maxOf(1, maxOf(root.width, root.height)))
            decoder.setTargetSize(info.size.width / scale, info.size.height / scale)
        }
    }.getOrNull()

    private fun play(uri: Uri) {
        releasePlayer()
        val start = { texture: SurfaceTexture ->
            val mp = MediaPlayer()
            runCatching {
                mp.setDataSource(this, uri)
                mp.setSurface(Surface(texture))
                mp.isLooping = true
                mp.setOnVideoSizeChangedListener { _, w, h -> fitVideo(w, h) }
                mp.setOnPreparedListener {
                    val v = if (reviewMuted) 0f else 1f
                    it.setVolume(v, v)
                    it.start()
                }
                mp.prepareAsync()
                player = mp
            }.onFailure { mp.release() }
        }
        if (reviewVideo.isAvailable) {
            reviewVideo.surfaceTexture?.let(start)
        } else {
            reviewVideo.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(s: SurfaceTexture, w: Int, h: Int) { start(s) }
                override fun onSurfaceTextureSizeChanged(s: SurfaceTexture, w: Int, h: Int) {}
                override fun onSurfaceTextureDestroyed(s: SurfaceTexture): Boolean { releasePlayer(); return true }
                override fun onSurfaceTextureUpdated(s: SurfaceTexture) {}
            }
        }
    }

    /** 整屏看录像：按比例放进屏幕（TextureView 会拉伸，自己算） */
    private fun fitVideo(w: Int, h: Int) {
        if (w == 0 || h == 0 || takenNoteMs > 0) return
        val vw = review.width.toFloat()
        val vh = review.height.toFloat()
        val scale = minOf(vw / w, vh / h)
        val lp = reviewVideo.layoutParams as FrameLayout.LayoutParams
        lp.width = (w * scale).toInt()
        lp.height = (h * scale).toInt()
        lp.gravity = Gravity.CENTER
        reviewVideo.layoutParams = lp
    }

    private fun toggleReviewSound() {
        val mp = player ?: return
        reviewMuted = !reviewMuted
        if (!reviewMuted) mp.seekTo(0)
        val v = if (reviewMuted) 0f else 1f
        mp.setVolume(v, v)
        reviewSound.visibility = if (reviewMuted && takenNoteMs > 0) View.VISIBLE else View.GONE
    }

    private fun releasePlayer() {
        player?.runCatching { stop(); release() }
        player = null
    }

    private fun retake() {
        releasePlayer()
        taken?.let { delete(it) }
        taken = null
        review.visibility = View.GONE
        reviewPhoto.setImageDrawable(null)
        render()
    }

    private fun send() {
        val uri = taken ?: return
        releasePlayer()
        val data = Intent().setData(uri)
            .putExtra(EXTRA_ROUND, takenNoteMs > 0)
            .putExtra(EXTRA_DURATION, takenNoteMs)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        taken = null
        setResult(RESULT_OK, data)
        finish()
    }

    private fun cancel() {
        if (recording != null) return
        taken?.let { delete(it) }
        taken = null
        setResult(RESULT_CANCELED)
        finish()
    }

    private fun delete(uri: Uri) {
        runCatching { contentResolver.delete(uri, null, null) }
    }

    // =====================================================================
    // 手势
    // =====================================================================

    /** 画面上：单击对焦、双击换摄像头、左右滑换模式、两指捏合放大、录着时一根手指上下拖放大 */
    private inner class StageTouch : View.OnTouchListener {
        private var downX = 0f
        private var downY = 0f
        private var startZoom = 1f
        private var pinching = false
        private var lastTapAt = -1L
        private var lastTapX = 0f
        private var lastTapY = 0f
        private val scale = ScaleGestureDetector(this@NativeCameraActivity, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            private var base = 1f
            private var span = 0f
            override fun onScaleBegin(d: ScaleGestureDetector): Boolean {
                pinching = true
                base = zoom
                span = d.currentSpan
                return true
            }
            override fun onScale(d: ScaleGestureDetector): Boolean {
                setZoom(CameraRules.zoomForPinch(base, span, d.currentSpan, zoomMin, zoomMax))
                return true
            }
        })

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouch(v: View, e: MotionEvent): Boolean {
            if (taken != null || camera == null) return false
            scale.onTouchEvent(e)
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startZoom = zoom
                    pinching = false
                }
                MotionEvent.ACTION_MOVE -> {
                    if (!pinching && e.pointerCount == 1 && recording != null) {
                        setZoom(CameraRules.zoomForDrag(startZoom, downY - e.rawY, root.height * 0.45f, zoomMin, zoomMax))
                    }
                }
                MotionEvent.ACTION_UP -> {
                    if (pinching) return true
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    val slop = CameraRules.TAP_SLOP_DP * density
                    if (abs(dx) < slop && abs(dy) < slop) {
                        val rootLoc = IntArray(2)
                        root.getLocationOnScreen(rootLoc)
                        val x = e.rawX - rootLoc[0]
                        val y = e.rawY - rootLoc[1]
                        if (CameraRules.isDoubleTap(lastTapAt, lastTapX, lastTapY, e.eventTime, x, y, density)) {
                            lastTapAt = -1
                            switchCamera()
                        } else {
                            lastTapAt = e.eventTime
                            lastTapX = x
                            lastTapY = y
                            focusAt(x, y)
                        }
                    } else if (recording == null) {
                        CameraRules.swipe(mode, dx, dy, density, noteAvailable)?.let { chooseMode(it) }
                    }
                }
            }
            return true
        }
    }

    /**
     * 快门：录着时按下先不停，往上拉放大，松手时没怎么拖才停；拍照模式按够 300 毫秒开始录（松手停），不够就是拍照；
     * 视频、视频消息点一下开始（手指没松开接着往上拉也能放大）
     */
    private inner class ShutterTouch : View.OnTouchListener {
        private var downY = 0f
        private var startZoom = 1f
        private var moved = false
        private var stopOnUp = false
        private var holding = false
        private val hold = Runnable {
            holding = true
            startZoom = zoom
            startRecording("hold")
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouch(v: View, e: MotionEvent): Boolean {
            if (taken != null || camera == null || busy) return true
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downY = e.rawY
                    startZoom = zoom
                    moved = false
                    stopOnUp = false
                    holding = false
                    when {
                        recording != null -> stopOnUp = true
                        mode == Mode.PHOTO -> if (videoCapture != null) main.postDelayed(hold, CameraRules.HOLD_MS)
                        else -> startRecording("tap")
                    }
                }
                MotionEvent.ACTION_MOVE -> {
                    if (recording == null) return true
                    val dy = downY - e.rawY
                    if (!moved && abs(dy) < CameraRules.TAP_SLOP_DP * density) return true
                    moved = true
                    setZoom(CameraRules.zoomForDrag(startZoom, dy, root.height * 0.45f, zoomMin, zoomMax))
                }
                MotionEvent.ACTION_UP -> {
                    main.removeCallbacks(hold)
                    when {
                        stopOnUp -> if (!moved) stopRecording()
                        holding -> stopRecording()
                        mode == Mode.PHOTO && recording == null -> takePhoto()
                    }
                }
                MotionEvent.ACTION_CANCEL -> {
                    main.removeCallbacks(hold)
                    if (holding) stopRecording()
                }
            }
            return true
        }
    }

    /** 「1×」：点一下 1× ↔ 2×，按着左右拖平滑调（往右拖 80dp 放大一倍） */
    private inner class PresetTouch : View.OnTouchListener {
        private var downX = 0f
        private var startZoom = 1f
        private var dragged = false

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouch(v: View, e: MotionEvent): Boolean {
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    startZoom = zoom
                    dragged = false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    if (!dragged && abs(dx) < 6 * density) return true
                    dragged = true
                    setZoom(startZoom * Math.pow(2.0, (dx / (80 * density)).toDouble()).toFloat())
                }
                MotionEvent.ACTION_UP -> if (!dragged) setZoom(CameraRules.nextPreset(zoom, zoomMin, zoomMax))
            }
            return true
        }
    }
}
