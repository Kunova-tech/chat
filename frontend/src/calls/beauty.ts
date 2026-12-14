// 视频通话的美颜（照手机上常见的「自然美颜」做）：摄像头画面发出去之前，用显卡（WebGL）把每一帧处理一遍：
// 磨皮（只在肤色上、保留轮廓、留一点皮肤质感）、美白、红润，再把皮肤以外的地方稍微锐化一点，画面不发蒙。
// 不用人脸识别模型，不瘦脸、不大眼。对方看到的和自己小窗里看到的一样（LiveKit 的 processor 换掉发出去的画面）。
//
// 两条路：
// - Chromium（Edge、Chrome、桌面版、安卓浏览器）：MediaStreamTrackProcessor / Generator 一帧一帧地拿、送，窗口切到后台也不停；
// - 别的（iPhone 的 Safari）：把画面画到 <canvas> 上，再用 captureStream 发出去。
// 一帧处理太慢（老电脑、显卡弱）就调 onSlow，由调用的人关掉美颜，不让通话卡住。
import type { Track, TrackProcessor, VideoProcessorOptions } from 'livekit-client'

/** 美颜的四个强度（0–1）。调试页（beauty-lab）会直接改它，通话里用默认值 */
export const beautyTuning = {
  /** 磨皮：把皮肤上的斑点、痘印、不均匀的肤色抹平 */
  smooth: 0.7,
  /** 美白：皮肤提亮（对数曲线，暗处多亮、亮处不过曝） */
  white: 0.35,
  /** 红润：皮肤稍微偏粉、饱和一点，不显得苍白 */
  rosy: 0.3,
  /** 清晰：皮肤以外的地方（眼睛、眉毛、头发、背景）稍微锐化，抵消摄像头本身的发糊 */
  sharp: 0.35,
}

/** 一帧平均超过这么多毫秒就算太慢（30 帧每秒是 33 毫秒一帧） */
const SLOW_MS = 45
/** 先跑这么多帧再判断（刚开始几帧要编译、上传，会慢一些） */
const WARMUP = 30

const VERTEX = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  // 画面第一行在纹理的 t = 0，WebGL 的 y 朝上：上下翻一下，读出来才是正的
  v_uv = vec2((a_pos.x + 1.0) * 0.5, 1.0 - (a_pos.y + 1.0) * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

// 磨皮用导向滤波的办法：看周围一圈（十几个像素）的平均和起伏，起伏小（斑点、痘印、肤色不匀）就往平均拉，
// 起伏大（眉毛、眼睛、嘴、头发的边）就保留，所以轮廓不糊；再把最细的纹理（1–2 个像素，毛孔）加回去一部分，皮肤不像塑料。
// 只在像皮肤的颜色上用（YCbCr 的肤色范围，边缘渐变），背景、衣服不磨。
// 安卓 BeautyProcessor.kt 里是同一个着色器，改这里要一起改那边。
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_tex;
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
}`

// 浏览器类型里还没有这两个（Chromium 才有）
interface TrackProcessorCtor {
  new (init: { track: MediaStreamTrack }): { readable: ReadableStream<VideoFrame> }
}
interface TrackGeneratorCtor {
  new (init: { kind: 'video' }): MediaStreamTrack & { writable: WritableStream<VideoFrame> }
}
const g = globalThis as unknown as {
  MediaStreamTrackProcessor?: TrackProcessorCtor
  MediaStreamTrackGenerator?: TrackGeneratorCtor
  VideoFrame?: typeof VideoFrame
  OffscreenCanvas?: typeof OffscreenCanvas
}

const insertable = () => !!(g.MediaStreamTrackProcessor && g.MediaStreamTrackGenerator && g.VideoFrame && g.OffscreenCanvas)

let supportedCache: boolean | undefined

/** 这个浏览器能不能开美颜：要有 WebGL，还要能把处理过的画面变回视频（两条路有一条就行） */
export function beautySupported(): boolean {
  if (supportedCache !== undefined) return supportedCache
  try {
    if (typeof document === 'undefined' || typeof WebGLRenderingContext === 'undefined') return (supportedCache = false)
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl')
    const capture = typeof (canvas as HTMLCanvasElement & { captureStream?: unknown }).captureStream === 'function'
    supportedCache = !!gl && (insertable() || capture)
    ;(gl?.getExtension('WEBGL_lose_context') as { loseContext?: () => void } | null)?.loseContext?.()
  } catch {
    supportedCache = false
  }
  return supportedCache
}

/** 一个 WebGL 画布，画一帧就处理一帧 */
class Renderer {
  private gl: WebGLRenderingContext
  private tex: WebGLTexture
  private uDx: WebGLUniformLocation | null
  private uDy: WebGLUniformLocation | null
  private uTuning: Record<keyof typeof beautyTuning, WebGLUniformLocation | null>
  readonly canvas: HTMLCanvasElement | OffscreenCanvas

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas
    // preserveDrawingBuffer：画完以后 VideoFrame / captureStream 还能读到这一帧
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: false, antialias: false }) as WebGLRenderingContext | null
    if (!gl) throw new Error('webgl unavailable')
    this.gl = gl
    const program = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, src)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(shader))
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('program: ' + gl.getProgramInfoLog(program))
    gl.useProgram(program)

    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const pos = gl.getAttribLocation(program, 'a_pos')
    gl.enableVertexAttribArray(pos)
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)

    this.tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    // 画面宽高不是 2 的幂：只能不重复、不用 mipmap
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    gl.uniform1i(gl.getUniformLocation(program, 'u_tex'), 0)
    this.uDx = gl.getUniformLocation(program, 'u_dx')
    this.uDy = gl.getUniformLocation(program, 'u_dy')
    this.uTuning = {
      smooth: gl.getUniformLocation(program, 'u_smooth'),
      white: gl.getUniformLocation(program, 'u_white'),
      rosy: gl.getUniformLocation(program, 'u_rosy'),
      sharp: gl.getUniformLocation(program, 'u_sharp'),
    }
  }

  /** 把一帧（VideoFrame 或 <video>）处理后画到画布上 */
  draw(source: TexImageSource, width: number, height: number) {
    const { gl, canvas } = this
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      gl.viewport(0, 0, width, height)
      // 磨皮的半径按 720p 定，画面小就跟着缩，别把小画面磨糊
      const scale = Math.max(0.5, height / 720)
      gl.uniform2f(this.uDx, scale / width, 0)
      gl.uniform2f(this.uDy, 0, scale / height)
    }
    for (const key of Object.keys(this.uTuning) as (keyof typeof beautyTuning)[]) gl.uniform1f(this.uTuning[key], beautyTuning[key])
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  get lost() {
    return this.gl.isContextLost()
  }

  dispose() {
    this.gl.deleteTexture(this.tex)
    ;(this.gl.getExtension('WEBGL_lose_context') as { loseContext?: () => void } | null)?.loseContext?.()
  }
}

/** 记一帧花了多久，平均太慢就报一次 */
function slowWatch(onSlow: () => void) {
  let frames = 0
  let avg = 0
  let told = false
  return (ms: number) => {
    frames++
    if (frames <= WARMUP) return
    avg = frames === WARMUP + 1 ? ms : avg * 0.9 + ms * 0.1
    if (!told && frames > WARMUP * 2 && avg > SLOW_MS) {
      told = true
      onSlow()
    }
  }
}

export interface BeautyOptions {
  /** 这台设备处理不过来（太慢、显卡出错）：调用的人应该关掉美颜 */
  onSlow: () => void
}

export type BeautyProcessor = TrackProcessor<Track.Kind.Video, VideoProcessorOptions>

/** 新建一个美颜处理器，用 LocalVideoTrack.setProcessor 装上；换摄像头、关了再开由 LiveKit 调 restart */
export function createBeautyProcessor({ onSlow }: BeautyOptions): BeautyProcessor {
  let stop: (() => void) | undefined
  const watch = slowWatch(onSlow)
  let failed = false
  const fail = () => {
    if (failed) return
    failed = true
    onSlow()
  }

  const processor: BeautyProcessor = {
    name: 'beauty',
    processedTrack: undefined,

    async init(opts) {
      stop?.()
      stop = insertable() ? startInsertable(opts.track) : startCanvas(opts.track, opts.element)
    },
    async restart(opts) {
      await processor.init(opts)
    },
    async destroy() {
      stop?.()
      stop = undefined
      processor.processedTrack = undefined
    },
  }

  // Chromium：一帧帧拿到 VideoFrame，处理完生成新的 VideoFrame 送出去
  function startInsertable(track: MediaStreamTrack) {
    const reader = new g.MediaStreamTrackProcessor!({ track })
    const writer = new g.MediaStreamTrackGenerator!({ kind: 'video' })
    const renderer = new Renderer(new g.OffscreenCanvas!(2, 2))
    const abort = new AbortController()
    const transform = new TransformStream<VideoFrame, VideoFrame>({
      transform(frame, out) {
        if (failed || renderer.lost) {
          fail()
          out.enqueue(frame)
          return
        }
        const t0 = performance.now()
        try {
          renderer.draw(frame, frame.displayWidth, frame.displayHeight)
          const next = new g.VideoFrame!(renderer.canvas as OffscreenCanvas, { timestamp: frame.timestamp, alpha: 'discard' })
          frame.close()
          out.enqueue(next)
          watch(performance.now() - t0)
        } catch {
          // 出错就把原画面送出去，画面不断
          fail()
          out.enqueue(frame)
        }
      },
    })
    reader.readable
      .pipeThrough(transform, { signal: abort.signal })
      .pipeTo(writer.writable, { signal: abort.signal })
      .catch(() => undefined)
    processor.processedTrack = writer
    return () => {
      abort.abort()
      writer.stop()
      renderer.dispose()
    }
  }

  // 别的浏览器：<video> 放着摄像头，每来一帧画到 <canvas> 上，canvas 的视频流发出去
  function startCanvas(track: MediaStreamTrack, element?: HTMLMediaElement) {
    const video = (element as HTMLVideoElement | undefined) ?? document.createElement('video')
    if (!element) {
      video.srcObject = new MediaStream([track])
      video.muted = true
      video.playsInline = true
      void video.play().catch(() => undefined)
    }
    const canvas = document.createElement('canvas')
    const renderer = new Renderer(canvas)
    const stream = (canvas as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(30)
    const out = stream.getVideoTracks()[0]
    let running = true
    const rvfc = 'requestVideoFrameCallback' in video
    const next = () => {
      if (!running) return
      if (rvfc) (video as HTMLVideoElement & { requestVideoFrameCallback(cb: () => void): number }).requestVideoFrameCallback(frame)
      else requestAnimationFrame(frame)
    }
    const frame = () => {
      if (!running) return
      if (video.videoWidth && !failed && !renderer.lost) {
        const t0 = performance.now()
        try {
          renderer.draw(video, video.videoWidth, video.videoHeight)
          watch(performance.now() - t0)
        } catch {
          fail()
        }
      } else if (renderer.lost) fail()
      next()
    }
    next()
    processor.processedTrack = out
    return () => {
      running = false
      out.stop()
      renderer.dispose()
      if (!element) video.srcObject = null
    }
  }

  return processor
}

const PREF = 'chat.calls.beauty'

/** 这台设备上次开没开美颜（第一次是关着的） */
export function loadBeautyPref(): boolean {
  try {
    return localStorage.getItem(PREF) === '1'
  } catch {
    return false
  }
}

export function saveBeautyPref(on: boolean) {
  try {
    localStorage.setItem(PREF, on ? '1' : '0')
  } catch {
    // 存不了就只管这一次通话
  }
}
