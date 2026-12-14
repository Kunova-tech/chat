package app.chat.mobile.call.live

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import android.webkit.CookieManager
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 通话画面里的头像：先画名字的头一个字（按 id 配色），网页给了头像地址就用 App 里的登录状态（WebView 的 Cookie）去拿照片。
 * 只拿本站的地址；拿到的照片按地址存一会儿。
 */
object Avatars {

    private val cache = LruCache<String, Bitmap>(32)
    private val pool = Executors.newFixedThreadPool(2)
    private val main = Handler(Looper.getMainLooper())

    fun initials(context: Context, seed: String, name: String): Drawable {
        val size = Math.round(96 * context.resources.displayMetrics.density)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val circle = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = CallLayout.avatarColor(seed) }
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, circle)
        val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xffffffff.toInt()
            textSize = size * 0.42f
            typeface = Typeface.DEFAULT_BOLD
            textAlign = Paint.Align.CENTER
        }
        val y = size / 2f - (text.descent() + text.ascent()) / 2
        canvas.drawText(CallLayout.initial(name), size / 2f, y, text)
        return BitmapDrawable(context.resources, bitmap)
    }

    /** 头像地址（站内路径或本站地址）→ 照片；拿不到给 null */
    fun load(context: Context, path: String, done: (Bitmap?) -> Unit) =
        loadFrom(context, CallSession.ui.value.info?.origin, path, done)

    /** 同上，网站地址自己给（来电界面：那时还没有通话画面的连接信息） */
    @JvmStatic
    fun loadFrom(context: Context, origin: String?, path: String, done: (Bitmap?) -> Unit) {
        val url = CallLayout.siteUrl(origin, path)
        if (url == null) {
            done(null)
            return
        }
        cache.get(url)?.let {
            done(it)
            return
        }
        val size = Math.round(96 * context.resources.displayMetrics.density)
        pool.execute {
            val bitmap = fetch(url, size)
            if (bitmap != null) cache.put(url, bitmap)
            main.post { done(bitmap) }
        }
    }

    private fun fetch(url: String, size: Int): Bitmap? {
        var connection: HttpURLConnection? = null
        return try {
            connection = URL(url).openConnection() as HttpURLConnection
            connection.connectTimeout = 8000
            connection.readTimeout = 8000
            CookieManager.getInstance().getCookie(url)?.let { connection.setRequestProperty("Cookie", it) }
            if (connection.responseCode != 200) return null
            val bytes = connection.inputStream.use { it.readBytes() }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= size && bounds.outHeight / (sample * 2) >= size) sample *= 2
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
        } catch (e: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }
}
