package app.chat.mobile.camera.live

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Looper
import android.provider.MediaStore
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import app.chat.mobile.camera.CaptureRequest
import java.io.File
import java.util.TimeZone

/**
 * 视频消息：把录好的（已经按取景剪成正方形、前置的已经左右翻）缩成 480×480、1 Mbps 的 H.264（和网页录的一样大），
 * 存进相册 DCIM/Chat。用系统的硬件编码器（Media3 Transformer，和 compress/VideoCompressor 一样）。
 */
object NoteMaker {

    fun make(context: Context, raw: File, done: (Uri?) -> Unit) {
        val out = File(context.cacheDir, "round-${System.currentTimeMillis()}.mp4")
        val encoders = DefaultEncoderFactory.Builder(context)
            .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(CameraRules.NOTE_BITS).build())
            .setEnableFallback(true)
            .build()
        val transformer = Transformer.Builder(context)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .setEncoderFactory(encoders)
            .setLooper(Looper.getMainLooper())
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, result: ExportResult) {
                    val uri = runCatching { save(context, out) }.getOrNull()
                    out.delete()
                    done(uri)
                }

                override fun onError(composition: Composition, result: ExportResult, e: ExportException) {
                    out.delete()
                    done(null)
                }
            })
            .build()
        // 正中剪成正方形再缩（取景是正中的圆，看到哪块就存哪块）
        val square = Presentation.createForWidthAndHeight(CameraRules.NOTE_SIZE, CameraRules.NOTE_SIZE,
            Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP)
        val item = EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(raw)))
            .setEffects(Effects(emptyList(), listOf(square)))
            .build()
        try {
            transformer.start(item, out.absolutePath)
        } catch (e: Exception) {
            done(null)
        }
    }

    private fun save(context: Context, file: File): Uri? {
        val name = CaptureRequest.fileName(CaptureRequest.Kind.VIDEO, System.currentTimeMillis(), TimeZone.getDefault())
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
            put(MediaStore.MediaColumns.RELATIVE_PATH, CaptureRequest.RELATIVE_PATH)
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return null
        resolver.openOutputStream(uri)?.use { output -> file.inputStream().use { it.copyTo(output) } } ?: run {
            resolver.delete(uri, null, null)
            return null
        }
        return uri
    }
}
