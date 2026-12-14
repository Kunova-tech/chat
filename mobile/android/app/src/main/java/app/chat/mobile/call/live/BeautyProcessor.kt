package app.chat.mobile.call.live

import android.graphics.Matrix
import android.opengl.EGL14
import android.opengl.EGLContext
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import livekit.org.webrtc.GlTextureFrameBuffer
import livekit.org.webrtc.RendererCommon
import livekit.org.webrtc.TextureBufferImpl
import livekit.org.webrtc.VideoFrame
import livekit.org.webrtc.VideoProcessor
import livekit.org.webrtc.VideoSink
import livekit.org.webrtc.YuvConverter
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 视频通话的美颜（和网页 `frontend/src/calls/beauty.ts` 一样的效果）：摄像头的每一帧发出去之前，用 OpenGL 磨皮（只在肤色上、保留轮廓）、
 * 提亮、一点红润。自己的小画面和对方看到的一样。
 *
 * 第一次开摄像头时装上（CallSession.publishCamera），之后开关美颜只改 [enabled]，不用重开摄像头。
 * 摄像头的帧在显卡里（OES 纹理），在同一个线程、同一个 EGL 上下文里画到自己的纹理上再交出去，不经过内存拷贝。
 * 不是纹理的帧、没有 EGL 上下文、出错了，都把原画面照样交出去，画面不断。处理太慢就调 [onSlow]，由 CallSession 关掉美颜。
 */
class BeautyProcessor(private val onSlow: () -> Unit) : VideoProcessor {

    /** 美颜开着；关着时原画面直接交出去。重新打开时，之前判过的「太慢」不算了，重新计时 */
    @Volatile
    var enabled = true
        set(value) {
            if (value && !field) {
                failed = false
                watch = SlowWatch()
            }
            field = value
        }

    @Volatile
    private var sink: VideoSink? = null
    private var gl: Gl? = null
    @Volatile
    private var watch = SlowWatch()
    @Volatile
    private var failed = false
    private var logged = false

    override fun setSink(sink: VideoSink?) {
        this.sink = sink
    }

    override fun onCapturerStarted(success: Boolean) {}

    override fun onCapturerStopped() {
        // 摄像头停了，它的 EGL 上下文也会跟着没了：下次按新的上下文重新建
        gl = null
    }

    override fun onFrameCaptured(frame: VideoFrame) {
        val out = sink ?: return
        val buffer = frame.buffer
        val context = EGL14.eglGetCurrentContext()
        if (!enabled || failed || buffer !is VideoFrame.TextureBuffer || context == EGL14.EGL_NO_CONTEXT) {
            out.onFrame(frame)
            return
        }
        val started = SystemClock.elapsedRealtimeNanos()
        val processed = try {
            val current = gl?.takeIf { it.context == context } ?: Gl(context).also { gl = it }
            current.process(buffer)
        } catch (e: Exception) {
            Log.w(TAG, "beauty failed: ${e.javaClass.simpleName}")
            fail()
            null
        }
        if (processed == null) {
            out.onFrame(frame)
            return
        }
        if (!logged) {
            logged = true
            Log.i(TAG, "beauty on: ${buffer.width}x${buffer.height} ${buffer.type}")
        }
        val next = VideoFrame(processed, frame.rotation, frame.timestampNs)
        out.onFrame(next)
        next.release()
        if (watch.add((SystemClock.elapsedRealtimeNanos() - started) / 1_000_000.0)) fail()
    }

    private fun fail() {
        if (failed) return
        failed = true
        onSlow()
    }

    /** 某一个 EGL 上下文里的 GL 东西（着色器、几块轮流用的画布） */
    private class Gl(val context: EGLContext) {
        private val oes = Program(true)
        private val rgb = Program(false)
        private val slots = List(3) { Slot(GlTextureFrameBuffer(GLES20.GL_RGBA)) }
        private val handler = Handler(Looper.myLooper() ?: Looper.getMainLooper())
        private val yuv = YuvConverter()

        /** 画一帧；三块画布都还被编码器占着时返回 null（这一帧发原画面） */
        fun process(buffer: VideoFrame.TextureBuffer): VideoFrame.Buffer? {
            val slot = slots.firstOrNull { it.free.compareAndSet(true, false) } ?: return null
            val width = buffer.width
            val height = buffer.height
            val frame = slot.frame
            frame.setSize(width, height)
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, frame.frameBufferId)
            GLES20.glViewport(0, 0, width, height)
            val program = if (buffer.type == VideoFrame.TextureBuffer.Type.OES) oes else rgb
            program.draw(buffer.textureId, RendererCommon.convertMatrixFromAndroidGraphicsMatrix(buffer.transformMatrix), width, height)
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
            // 编码器、自己的小画面用完（引用数到 0）这块画布才能再用
            return TextureBufferImpl(width, height, VideoFrame.TextureBuffer.Type.RGB, frame.textureId, Matrix(), handler, yuv) {
                slot.free.set(true)
            }
        }
    }

    private class Slot(val frame: GlTextureFrameBuffer) {
        val free = AtomicBoolean(true)
    }

    private class Program(private val oes: Boolean) {
        private val id: Int
        private val aPos: Int
        private val uTexMatrix: Int
        private val uDx: Int
        private val uDy: Int

        init {
            val fragment = (if (oes) "#extension GL_OES_EGL_image_external : require\n" else "") +
                FRAGMENT.replace("SAMPLER", if (oes) "samplerExternalOES" else "sampler2D")
            id = GLES20.glCreateProgram()
            GLES20.glAttachShader(id, shader(GLES20.GL_VERTEX_SHADER, VERTEX))
            GLES20.glAttachShader(id, shader(GLES20.GL_FRAGMENT_SHADER, fragment))
            GLES20.glLinkProgram(id)
            val ok = IntArray(1)
            GLES20.glGetProgramiv(id, GLES20.GL_LINK_STATUS, ok, 0)
            if (ok[0] == 0) throw IllegalStateException("link: " + GLES20.glGetProgramInfoLog(id))
            aPos = GLES20.glGetAttribLocation(id, "a_pos")
            uTexMatrix = GLES20.glGetUniformLocation(id, "u_texMatrix")
            uDx = GLES20.glGetUniformLocation(id, "u_dx")
            uDy = GLES20.glGetUniformLocation(id, "u_dy")
            GLES20.glUseProgram(id)
            GLES20.glUniform1i(GLES20.glGetUniformLocation(id, "u_tex"), 0)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(id, "u_smooth"), SMOOTH)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(id, "u_white"), WHITE)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(id, "u_rosy"), ROSY)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(id, "u_sharp"), SHARP)
        }

        fun draw(texture: Int, texMatrix: FloatArray, width: Int, height: Int) {
            GLES20.glUseProgram(id)
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            val target = if (oes) GLES11Ext.GL_TEXTURE_EXTERNAL_OES else GLES20.GL_TEXTURE_2D
            GLES20.glBindTexture(target, texture)
            GLES20.glUniformMatrix4fv(uTexMatrix, 1, false, texMatrix, 0)
            // 周围取样的一步：输出画面上的一个像素，经过纹理矩阵（可能转了、裁了）是纹理里的多少；磨皮半径按 720p 定，画面小就缩
            val scale = maxOf(0.5f, minOf(width, height) / 720f)
            GLES20.glUniform2f(uDx, texMatrix[0] * scale / width, texMatrix[1] * scale / width)
            GLES20.glUniform2f(uDy, texMatrix[4] * scale / height, texMatrix[5] * scale / height)
            GLES20.glEnableVertexAttribArray(aPos)
            GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, QUAD)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
            GLES20.glDisableVertexAttribArray(aPos)
            GLES20.glBindTexture(target, 0)
        }

        private fun shader(type: Int, source: String): Int {
            val shader = GLES20.glCreateShader(type)
            GLES20.glShaderSource(shader, source)
            GLES20.glCompileShader(shader)
            val ok = IntArray(1)
            GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, ok, 0)
            if (ok[0] == 0) throw IllegalStateException("shader: " + GLES20.glGetShaderInfoLog(shader))
            return shader
        }
    }

    companion object {
        private const val TAG = "ChatBeauty"

        /** 美颜的四个强度（0–1），和网页 beauty.ts 的 beautyTuning 一样 */
        private const val SMOOTH = 0.7f
        private const val WHITE = 0.35f
        private const val ROSY = 0.3f
        private const val SHARP = 0.35f

        private val QUAD: FloatBuffer = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
            put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f))
            position(0)
        }

        // 纹理坐标经过摄像头给的矩阵（WebRTC 的约定：画面 (0,0)–(1,1) 乘上矩阵才是纹理里的位置）
        private const val VERTEX = """
attribute vec2 a_pos;
uniform mat4 u_texMatrix;
varying vec2 v_uv;
void main() {
  v_uv = (u_texMatrix * vec4((a_pos + 1.0) * 0.5, 0.0, 1.0)).xy;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}"""

        // 和网页的着色器一样（导向滤波磨皮 + 肤色范围 + 美白 + 红润 + 清晰），只是取样的一步分成 x、y 两个方向（纹理可能是转过的）
        private const val FRAGMENT = """
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform SAMPLER u_tex;
uniform vec2 u_dx;
uniform vec2 u_dy;
uniform float u_smooth;
uniform float u_white;
uniform float u_rosy;
uniform float u_sharp;
varying vec2 v_uv;

float skin(vec3 c) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  float cb = 0.5 + dot(c, vec3(-0.168736, -0.331264, 0.5));
  float cr = 0.5 + dot(c, vec3(0.5, -0.418688, -0.081312));
  float m = smoothstep(0.26, 0.32, cb) * (1.0 - smoothstep(0.48, 0.54, cb))
          * smoothstep(0.50, 0.55, cr) * (1.0 - smoothstep(0.66, 0.71, cr));
  return m * smoothstep(0.06, 0.18, y);
}

vec3 at(vec2 d) {
  return texture2D(u_tex, v_uv + d.x * u_dx + d.y * u_dy).rgb;
}

void main() {
  vec3 c = at(vec2(0.0));
  // 最近一圈（1.5 像素）的平均：c 减去它就是最细的纹理（毛孔、睫毛、发丝）
  vec3 near = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    near += at(vec2(cos(a), sin(a)) * 1.5);
  }
  near /= 8.0;
  vec3 fine = c - near;

  // 大一圈（到 12 像素）的平均和起伏
  vec3 sum = c;
  vec3 sq = c * c;
  float total = 1.0;
  for (int ring = 1; ring <= 4; ring++) {
    float r = float(ring) * 3.0;
    float w = exp(-float(ring * ring) / 10.0);
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.523599 + float(ring) * 0.26;
      vec3 s = at(vec2(cos(a), sin(a)) * r);
      sum += s * w;
      sq += s * s * w;
      total += w;
    }
  }
  vec3 mean = sum / total;
  vec3 variance = max(sq / total - mean * mean, 0.0);
  // 起伏比 0.008（大约 9% 的亮度差）小的抹平，大的当作轮廓留着
  vec3 keep = variance / (variance + 0.008);
  vec3 smoothed = mean + keep * (c - mean) + fine * 0.35;
  // 斑点的颜色可能不像皮肤，按周围的平均色判断是不是皮肤
  float mask = skin(mean);
  vec3 o = mix(c, smoothed, u_smooth * mask);

  // 美白：对数曲线，主要在皮肤上，别的地方只带一点（不然整个画面发灰）
  vec3 white = log(1.0 + 3.0 * clamp(o, 0.0, 1.0)) / log(4.0);
  o = mix(o, white, u_white * (0.1 + 0.9 * mask));

  // 红润：皮肤上饱和一点、稍微偏粉
  float luma = dot(o, vec3(0.299, 0.587, 0.114));
  vec3 rosy = mix(vec3(luma), o, 1.18) * vec3(1.02, 0.995, 1.0);
  o = mix(o, rosy, u_rosy * mask);

  // 清晰：皮肤以外锐化（皮肤上少锐化，不然毛孔又出来了）
  o += fine * u_sharp * 1.6 * (1.0 - 0.85 * mask);
  gl_FragColor = vec4(clamp(o, 0.0, 1.0), 1.0);
}"""
    }
}

/**
 * 记每一帧花了多久：先跑 [warmup] 帧不算（刚开始要编译着色器），之后平均超过 [slowMs] 毫秒就算处理不过来，只报一次。
 * 不依赖安卓，有 JUnit 测试。
 */
class SlowWatch(private val warmup: Int = 30, private val slowMs: Double = 45.0) {
    private var frames = 0
    private var average = 0.0
    private var told = false

    /** 记一帧；这一帧让平均第一次超过上限时返回 true */
    fun add(ms: Double): Boolean {
        frames++
        if (frames <= warmup) return false
        average = if (frames == warmup + 1) ms else average * 0.9 + ms * 0.1
        if (!told && frames > warmup * 2 && average > slowMs) {
            told = true
            return true
        }
        return false
    }
}
