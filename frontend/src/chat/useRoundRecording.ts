import { useCallback, useEffect, useRef, useState } from 'react'
import { canvasRecording, cameraSupport, MAX_ROUND_MS, problemOf, ROUND_BITS, ROUND_SIZE } from './cameraSupport'
import { ClipRecorder, type Clip } from './clipRecorder'
import { autoFocus } from './cameraFocus'
import { applyHardwareZoom, clampZoom, zoomRange, ZoomFeed, type ZoomRange } from './cameraZoom'

/** 圆形视频消息出的问题，显示在输入框下面 */
export type RoundProblem = 'insecure' | 'unsupported' | 'denied' | 'no_camera' | 'failed' | 'empty' | 'too_short'

export type RoundPhase = 'idle' | 'starting' | 'recording'

/** 短于这个不发（和语音一样，按一下就松开的是换模式） */
export const MIN_ROUND_MS = 1000

/** 这台设备能不能录圆形视频消息：要摄像头、能把 canvas 录下来 */
export function roundSupport(): 'ok' | 'insecure' | 'unsupported' {
  const camera = cameraSupport()
  if (camera !== 'ok') return camera
  return canvasRecording() && ClipRecorder.supported() ? 'ok' : 'unsupported'
}

const NO_ZOOM: ZoomRange = { min: 1, max: 1, hardware: false, torch: false }
const AUDIO_BITS = 64_000

/**
 * 输入框里按住录的圆形视频消息（像 WhatsApp）：start() 开前置摄像头和麦克风，画面出来、编码器预热好就开始录；
 * finish() 停下交给 onRecorded，cancel() 扔掉。录的是正方形 canvas（cameraZoom 的 ZoomFeed），所以放大录得进去，
 * 换前后摄像头也不断：canvas 一直画同一个 video，声音轨不换。
 * video 由 RoundRecorder 画出来后经 attach 交给这里（iPhone 上不在页面里的 video 不出画面）。
 */
export function useRoundRecording(onRecorded: (clip: Clip) => void) {
  const [phase, setPhase] = useState<RoundPhase>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [problem, setProblem] = useState<RoundProblem | null>(null)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [range, setRange] = useState<ZoomRange>(NO_ZOOM)
  const [zoom, setZoomState] = useState(1)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const video = useRef<HTMLVideoElement | null>(null)
  const media = useRef<MediaStream | null>(null)
  const feed = useRef<ZoomFeed | null>(null)
  const recorder = useRef<ClipRecorder | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const zoomRef = useRef(1)
  const rangeRef = useRef<ZoomRange>(NO_ZOOM)
  // 每次 start 加一：上一次还没开好的结果不要了
  const run = useRef(0)
  // 画面出来以后要做的（开始录）
  const whenShown = useRef<(() => void) | null>(null)
  const onRecordedRef = useRef(onRecorded)
  // 到 60 秒时计时器调它停下（finish 在下面才定义）
  const finishRef = useRef<() => void>(() => undefined)
  useEffect(() => {
    onRecordedRef.current = onRecorded
  })

  const release = useCallback(() => {
    window.clearInterval(timer.current)
    whenShown.current = null
    recorder.current?.dispose()
    recorder.current = null
    feed.current?.stop()
    feed.current = null
    media.current?.getTracks().forEach((t) => t.stop())
    media.current = null
    setStream(null)
    setPhase('idle')
    setElapsed(0)
    setFacing('user')
    zoomRef.current = 1
    setZoomState(1)
  }, [])

  /** 画面有了：建 canvas、录像机，预热好就开始录，开始计时 */
  const begin = useCallback((id: number) => {
    const v = video.current
    const s = media.current
    if (id !== run.current || !v || !s) return
    const f = new ZoomFeed(v, ROUND_SIZE, ROUND_SIZE)
    // 一开始总是前置摄像头：录进去的也像照镜子，和屏幕上看到的一样
    f.mirror = true
    const source = f.stream(s.getAudioTracks())
    if (!source) {
      f.stop()
      setProblem('unsupported')
      release()
      return
    }
    feed.current = f
    const r = new ClipRecorder(source, { videoBits: ROUND_BITS, audioBits: AUDIO_BITS, prefix: 'round' })
    recorder.current = r
    if (!r.start()) {
      setProblem('unsupported')
      release()
      return
    }
    setPhase('recording')
    timer.current = window.setInterval(() => {
      const ms = r.elapsed
      setElapsed(ms)
      if (ms >= MAX_ROUND_MS) finishRef.current()
    }, 200)
  }, [release])

  /** RoundRecorder 画出 video 后交过来；画面出来（loadedmetadata）就开始 */
  const attach = useCallback((el: HTMLVideoElement | null) => {
    video.current = el
    if (!el || !media.current) return
    if (el.srcObject !== media.current) el.srcObject = media.current
    void el.play().catch(() => undefined)
    const go = whenShown.current
    if (!go) return
    if (el.videoWidth) {
      whenShown.current = null
      go()
    } else {
      el.addEventListener('loadedmetadata', () => {
        if (whenShown.current !== go) return
        whenShown.current = null
        go()
      }, { once: true })
    }
  }, [])

  const start = useCallback(async () => {
    const support = roundSupport()
    if (support !== 'ok') {
      setProblem(support)
      return
    }
    if (phase !== 'idle') return
    const id = ++run.current
    setProblem(null)
    setPhase('starting')
    const constraints = { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 960 } }
    let s: MediaStream
    try {
      s = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: true })
        // 没给麦克风：照样录，没有声音
        .catch(() => navigator.mediaDevices.getUserMedia({ video: constraints, audio: false }))
    } catch (e) {
      if (id === run.current) {
        setPhase('idle')
        const p = problemOf(e)
        setProblem(p === 'no_camera' ? 'no_camera' : p === 'denied' ? 'denied' : 'failed')
      }
      return
    }
    if (id !== run.current) {
      // 还在等摄像头时已经松手、取消了
      s.getTracks().forEach((t) => t.stop())
      return
    }
    media.current = s
    setStream(s)
    autoFocus(s.getVideoTracks()[0])
    const found = zoomRange(s.getVideoTracks()[0])
    rangeRef.current = found
    setRange(found)
    whenShown.current = () => begin(id)
    // video 可能已经在页面里了
    if (video.current) attach(video.current)
  }, [phase, begin, attach])

  const finish = useCallback(() => {
    const r = recorder.current
    run.current++
    if (!r) {
      release()
      return
    }
    recorder.current = null
    void r.stop(true).then((result) => {
      release()
      if (result === null) return
      if (result === 'empty') setProblem('empty')
      else if (result.durationMs < MIN_ROUND_MS) setProblem('too_short')
      else onRecordedRef.current(result)
    })
  }, [release])
  useEffect(() => {
    finishRef.current = finish
  })

  const cancel = useCallback(() => {
    run.current++
    release()
  }, [release])

  /** 放大：摄像头能变焦就让它变，不能就改 canvas 裁的大小 */
  const setZoom = useCallback((value: number) => {
    const z = clampZoom(value, rangeRef.current)
    zoomRef.current = z
    setZoomState(z)
    if (rangeRef.current.hardware) applyHardwareZoom(media.current?.getVideoTracks()[0], z)
    else if (feed.current) feed.current.zoom = z
  }, [])

  /** 换前后摄像头：只换画面轨，声音轨、canvas、录像都不断 */
  const switchCamera = useCallback(async () => {
    const s = media.current
    if (!s) return
    const next = facing === 'user' ? 'environment' : 'user'
    let fresh: MediaStream
    try {
      fresh = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next, width: { ideal: 960 }, height: { ideal: 960 } } })
    } catch {
      return
    }
    if (media.current !== s) {
      fresh.getTracks().forEach((t) => t.stop())
      return
    }
    s.getVideoTracks().forEach((t) => {
      t.stop()
      s.removeTrack(t)
    })
    fresh.getVideoTracks().forEach((t) => s.addTrack(t))
    autoFocus(fresh.getVideoTracks()[0])
    const found = zoomRange(fresh.getVideoTracks()[0])
    rangeRef.current = found
    setRange(found)
    zoomRef.current = 1
    setZoomState(1)
    if (feed.current) {
      feed.current.zoom = 1
      feed.current.mirror = next === 'user'
    }
    setFacing(next)
    const v = video.current
    if (v) {
      v.srcObject = new MediaStream(s.getTracks())
      void v.play().catch(() => undefined)
    }
  }, [facing])

  // 离开会话、关掉页面：录了一半的扔掉，摄像头关掉
  useEffect(() => () => {
    run.current++
    recorder.current?.dispose()
    feed.current?.stop()
    media.current?.getTracks().forEach((t) => t.stop())
    window.clearInterval(timer.current)
  }, [])

  return { phase, elapsed, problem, setProblem, start, finish, cancel, attach, stream, facing, range, zoom, setZoom,
    switchCamera }
}
