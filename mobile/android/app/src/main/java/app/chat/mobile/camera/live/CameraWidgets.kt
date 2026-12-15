package app.chat.mobile.camera.live

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import android.view.ViewOutlineProvider

/** 原生相机用到的几个颜色（和网页 chat.css 的相机一样） */
object CamColors {
    const val RED = 0xFFEF4767.toInt()
    const val RED_RING = 0xFFF0718A.toInt()
    const val VIOLET = 0xFF8A69E8.toInt()
    const val FOCUS = 0xFFFFD54A.toInt()
    const val GLASS = 0x66101626
    const val WHITE = Color.WHITE
}

/**
 * 快门：外圈白环，里面拍照是白圆、视频是红圆、视频消息是紫圆；录着时整个变红（视频消息还是紫），外圈走进度
 */
class ShutterView(context: Context) : View(context) {
    var mode = CameraRules.Mode.PHOTO
        set(value) { field = value; invalidate() }
    var recording = false
        set(value) { field = value; invalidate() }
    var progress = 0f
        set(value) { field = value; invalidate() }

    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = Color.WHITE }
    private val arc = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val box = RectF()

    override fun onDraw(canvas: Canvas) {
        val d = resources.displayMetrics.density
        val cx = width / 2f
        val cy = height / 2f
        val r = minOf(width, height) / 2f - 3 * d
        ring.strokeWidth = 4 * d
        ring.alpha = if (recording) 110 else 255
        canvas.drawCircle(cx, cy, r, ring)
        if (recording && progress > 0f) {
            arc.strokeWidth = 4 * d
            arc.color = if (mode == CameraRules.Mode.NOTE) CamColors.VIOLET else CamColors.RED_RING
            box.set(cx - r, cy - r, cx + r, cy + r)
            canvas.drawArc(box, -90f, 360f * progress, false, arc)
        }
        fill.color = when {
            mode == CameraRules.Mode.NOTE -> CamColors.VIOLET
            recording || mode == CameraRules.Mode.VIDEO -> CamColors.RED
            else -> Color.WHITE
        }
        // 录着时里面的圆大一些（整个变红），像 WhatsApp
        val inner = if (recording) r - 6 * d else r - 9 * d
        canvas.drawCircle(cx, cy, inner, fill)
    }
}

/** 视频消息模式的外圈进度（围着圆形取景） */
class NoteRingView(context: Context) : View(context) {
    var progress = 0f
        set(value) { field = value; invalidate() }
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        color = CamColors.VIOLET
    }
    private val box = RectF()

    override fun onDraw(canvas: Canvas) {
        if (progress <= 0f) return
        val d = resources.displayMetrics.density
        paint.strokeWidth = 4 * d
        val inset = 2 * d
        box.set(inset, inset, width - inset, height - inset)
        canvas.drawArc(box, -90f, 360f * progress, false, paint)
    }
}

/** 点画面对焦时的黄色方框 */
class FocusRingView(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = CamColors.FOCUS }
    private val box = RectF()

    override fun onDraw(canvas: Canvas) {
        val d = resources.displayMetrics.density
        paint.strokeWidth = 1.5f * d
        box.set(d, d, width - d, height - d)
        canvas.drawRoundRect(box, 12 * d, 12 * d, paint)
    }
}

/** 把一个 View 剪成圆（视频消息的取景、录好后的预览） */
object OvalOutline : ViewOutlineProvider() {
    override fun getOutline(view: View, outline: Outline) {
        outline.setOval(0, 0, view.width, view.height)
    }
}
