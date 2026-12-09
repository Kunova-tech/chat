import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { SwitchCameraIcon } from '../ui/icons'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'
import { isIOS } from '../lib/ios'

/** 录视频最长 2 分钟（720p、约 1.2 Mbps，2 分钟约 18 MB，不超过附件的 25 MB） */
const MAX_VIDEO_MS = 120_000
const VIDEO_BITS = 1_200_000
const AUDIO_BITS = 64_000

type Facing = 'user' | 'environment'
export type CameraProblem = 'insecure' | 'unsupported' | 'denied' | 'no_camera' | 'failed' | 'empty'

/** 拍好、录好还没用的那一份 */
interface Taken {
  file: File
  url: string
}

/** 摄像头能不能用：和麦克风一样，只在 https 或 localhost 下有 */
function cameraSupport(): 'ok' | 'insecure' | 'unsupported' {
  if (window.isSecureContext === false) return 'insecure'
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported'
  return 'ok'
}

/**
 * 浏览器能录的视频格式：先 webm（Chrome、Edge、安卓、Firefox）。Edge 说能录 mp4，录出来却只有声音没有画面（实测），
 * 所以 mp4 排在后面，只有不会录 webm 的 Safari / iPhone 用它（Safari 录的 mp4 是好的）。
 * webm 里没有时长，播放时由 fixInfiniteDuration 补上
 */
function pickVideoType(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const wanted = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/webm;codecs=vp9,opus',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4']
  return wanted.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? ''
}

/** 文件名带上拍的时间：photo-20261208-153012.jpg */
function stampedName(prefix: string, ext: string) {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${prefix}-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${ext}`
}

/**
 * 预热视频编码器：开一个录制，录到的扔掉，出了第一块数据（或者等满 5 秒）就停，再叫 done。
 * 不预热的话第一次录的头几秒是空的，录得短就整段都没有。keepStop 拿到「提前停」的办法，关弹窗时用。
 */
function warmUp(s: MediaStream, done: () => void, keepStop: (stop: () => void) => void) {
  if (typeof MediaRecorder === 'undefined') return done()
  let r: MediaRecorder
  try {
    const type = pickVideoType()
    r = new MediaRecorder(s, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: VIDEO_BITS })
  } catch {
    return done()
  }
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    window.clearTimeout(timeout)
    r.ondataavailable = null
    if (r.state !== 'inactive') r.stop()
  }
  const timeout = window.setTimeout(() => {
    finish()
    done()
  }, 5_000)
  r.ondataavailable = () => {
    finish()
    done()
  }
  keepStop(finish)
  r.start(250)
}

function problemOf(e: unknown): CameraProblem {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no_camera'
  return 'failed'
}

/** 按住多久算录像（短于这个是拍照） */
const HOLD_MS = 300
/** 按住时往上滑多少像素锁定 */
const LOCK_PX = 70

/**
 * 拍照 / 录视频，像 WhatsApp 只有一个快门：点一下拍照，按住录像、松手停；按住时往上滑锁定，松手也接着录，再点一下停。
 * 键盘上空格、回车也一样（按一下拍照，按住录像）。拍好、录好先看一眼：「重拍」或「用这张 / 用这段」，
 * 用了就交给 onUse，放进输入框的附件里（和选的文件一样上传，可以再打字一起发）。
 * 摄像头一打开就连麦克风一起开（没给麦克风也能拍照，录的视频没声音），并马上预热视频编码器，按住时就能录。
 * 弹窗放在输入框的 <form> 里，所以里面的按钮都写 type="button"，不然一点就把消息发出去了。
 * photoOnly：只拍照（旧版安卓 App 里 WebView 录的视频是黑的、关掉就没了，录视频让人先用手机相机录好再从曲别针选），不要麦克风。
 */
export function CameraDialog({ open, onClose, onUse, defaultFacing = 'user', photoOnly = false }: {
  open: boolean
  onClose: () => void
  onUse: (file: File) => void
  defaultFacing?: Facing
  photoOnly?: boolean
}) {
  const { t } = useTranslation()
  const [facing, setFacing] = useState<Facing>(defaultFacing)
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [ready, setReady] = useState(false)
  const [noMic, setNoMic] = useState(false)
  const [recording, setRecording] = useState(false)
  const [locked, setLocked] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [taken, setTaken] = useState<Taken | null>(null)
  const [cameras, setCameras] = useState(0)
  // 「再试一次」时加一，让摄像头重新打开
  const [attempt, setAttempt] = useState(0)
  const live = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const timer = useRef<number | undefined>(undefined)
  // 按下快门的位置（还按着时不为 null）和「按够久就开始录」的计时器
  const pressY = useRef<number | null>(null)
  const holdTimer = useRef<number | undefined>(undefined)
  // 编码器预热好了没有；没好就先记下「好了马上开始录」
  const warmed = useRef(false)
  const afterWarm = useRef<(() => void) | null>(null)

  // 局域网 IP、老浏览器：根本拿不到摄像头，直接说原因
  const support = open ? cameraSupport() : 'ok'
  const shownProblem: CameraProblem | null = support !== 'ok' ? support : problem

  // 打开摄像头和麦克风；已经拍好在预览时不开。ready、problem 在换摄像头、重拍的地方清掉
  useEffect(() => {
    if (!open || taken || cameraSupport() !== 'ok') return
    let cancelled = false
    let cooling = () => {}
    warmed.current = false
    const video = { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }
    const media = navigator.mediaDevices
    media
      .getUserMedia({ video, audio: !photoOnly })
      .then((s) => ({ s, mic: true }))
      // 没给麦克风或没有麦克风：只开摄像头，照样能拍照，录的视频没有声音
      .catch(() => media.getUserMedia({ video, audio: false }).then((s) => ({ s, mic: false })))
      .then(({ s, mic }) => {
        if (cancelled) {
          s.getTracks().forEach((track) => track.stop())
          return
        }
        stream.current = s
        if (live.current) {
          live.current.srcObject = s
          void live.current.play().catch(() => undefined)
        }
        setNoMic(!mic && !photoOnly)
        setReady(true)
        // 编码器第一次启动要好几秒，这期间录的什么都没有：先开一个丢掉的录制预热，按住快门时就能马上录
        if (!photoOnly) warmUp(s, () => {
          if (cancelled) return
          warmed.current = true
          afterWarm.current?.()
          afterWarm.current = null
        }, (stop) => (cooling = stop))
        // 有几个摄像头：两个以上才显示「切换摄像头」
        void navigator.mediaDevices.enumerateDevices?.().then((list) =>
          setCameras(list.filter((d) => d.kind === 'videoinput').length))
      })
      .catch((e: unknown) => {
        if (!cancelled) setProblem(problemOf(e))
      })
    return () => {
      cancelled = true
      cooling()
      stream.current?.getTracks().forEach((track) => track.stop())
      stream.current = null
    }
  }, [open, facing, taken, attempt, photoOnly])

  /** 关掉弹窗：录了一半的扔掉，预览地址释放 */
  const close = () => {
    cancelPress()
    stopRecording(false)
    if (taken) URL.revokeObjectURL(taken.url)
    setTaken(null)
    restart()
    onClose()
  }

  /** 摄像头要重新打开（换摄像头、重拍）：先当没准备好，旧的问题清掉 */
  const restart = () => {
    setReady(false)
    setProblem(null)
  }

  const retry = () => {
    restart()
    setAttempt((n) => n + 1)
  }

  const shoot = () => {
    const video = live.current
    if (!video || !video.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    canvas.toBlob((blob) => {
      if (!blob) return
      const file = new File([blob], stampedName('photo', 'jpg'), { type: 'image/jpeg' })
      setTaken({ file, url: URL.createObjectURL(blob) })
    }, 'image/jpeg', 0.9)
  }

  /** 按够久了：界面先进入录像，编码器预热好了才真的开始录（一般早就好了） */
  const beginRecording = () => {
    setLocked(false)
    setElapsed(0)
    setRecording(true)
    if (warmed.current) startRecording()
    else afterWarm.current = startRecording
  }

  function startRecording() {
    const s = stream.current
    if (!s || typeof MediaRecorder === 'undefined') {
      stopRecording(false)
      setProblem('unsupported')
      return
    }
    const type = pickVideoType()
    const chunks: Blob[] = []
    let r: MediaRecorder
    try {
      r = new MediaRecorder(s, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: VIDEO_BITS,
        audioBitsPerSecond: AUDIO_BITS })
    } catch {
      stopRecording(false)
      setProblem('unsupported')
      return
    }
    r.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    }
    r.onstop = () => {
      const mime = (r.mimeType || type || 'video/webm').split(';')[0]
      const blob = new Blob(chunks, { type: mime })
      // 电脑太忙、编码器没跟上时可能什么都没录到：说明一下，让人重录，不交出一个空文件
      if (blob.size === 0) {
        setProblem('empty')
        return
      }
      const file = new File([blob], stampedName('video', mime.includes('mp4') ? 'mp4' : 'webm'), { type: mime })
      setTaken({ file, url: URL.createObjectURL(blob) })
    }
    // 从真正开始录的那一刻计时（事件的 timeStamp 和 performance.now 同一个起点）
    r.onstart = (e) => {
      // 刚开始就已经停了（松手太快）：不再计时
      if (recorder.current !== r) return
      const startedAt = e.timeStamp
      timer.current = window.setInterval(() => {
        const ms = performance.now() - startedAt
        setElapsed(ms)
        if (ms >= MAX_VIDEO_MS) stopRecording(true)
      }, 250)
    }
    recorder.current = r
    r.start(1000)
  }

  /** keep：停下后要不要留下录好的那段 */
  function stopRecording(keep: boolean) {
    window.clearInterval(timer.current)
    afterWarm.current = null
    const r = recorder.current
    recorder.current = null
    setRecording(false)
    setLocked(false)
    if (!r) return
    if (!keep) r.onstop = null
    if (r.state !== 'inactive') r.stop()
  }

  /** 按下快门：锁定录像时这一下是「停止」；不然先等等，按够 HOLD_MS 就开始录 */
  const press = (y: number) => {
    if (!ready || shownProblem || taken || pressY.current !== null) return
    if (recording) {
      stopRecording(true)
      return
    }
    // 只拍照：按下就拍
    if (photoOnly) return shoot()
    pressY.current = y
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = undefined
      beginRecording()
    }, HOLD_MS)
  }

  /** 按着往上滑：滑够了就锁定 */
  const move = (y: number) => {
    if (pressY.current === null || !recording || locked) return
    if (pressY.current - y > LOCK_PX) setLocked(true)
  }

  /** 松开：没按够久就是拍照；在录、没锁定就停下留着 */
  const release = () => {
    if (pressY.current === null) return
    pressY.current = null
    if (holdTimer.current !== undefined) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      shoot()
      return
    }
    if (recording && !locked) stopRecording(true)
  }

  /** 手指被系统抢走（来电、滚动）：不拍照；在录、没锁定就停下留着 */
  function cancelPress() {
    if (pressY.current === null) return
    pressY.current = null
    if (holdTimer.current !== undefined) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      return
    }
    if (recording && !locked) stopRecording(true)
  }

  const retake = () => {
    if (taken) URL.revokeObjectURL(taken.url)
    setTaken(null)
    restart()
  }

  const use = () => {
    if (!taken) return
    onUse(taken.file)
    // 预览地址留给输入框里的缩略图用一会儿再释放
    const url = taken.url
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    setTaken(null)
    restart()
    onClose()
  }

  const switchCamera = () => {
    restart()
    setFacing((f) => (f === 'user' ? 'environment' : 'user'))
  }

  const takenVideo = taken?.file.type.startsWith('video/') ?? false
  const hint = recording ? (locked ? t('chat.cameraHintLocked') : t('chat.cameraHintHolding'))
    : t(photoOnly ? 'chat.cameraHintPhotoOnly' : 'chat.cameraHint')
  const shutterLabel = recording ? t('chat.cameraStop') : t(photoOnly ? 'chat.cameraTakePhoto' : 'chat.cameraShutter')
  const isShutterKey = (key: string) => key === ' ' || key === 'Enter'

  return (
    <Dialog
      open={open}
      title={t(photoOnly ? 'chat.cameraTakePhoto' : 'chat.camera')}
      onClose={close}
      className="camera-dialog"
      actions={
        taken ? (
          <>
            <Button type="button" variant="quiet" onClick={retake}>
              {takenVideo ? t('chat.cameraRerecord') : t('chat.cameraRetake')}
            </Button>
            <Button type="button" onClick={use}>{takenVideo ? t('chat.cameraUseVideo') : t('chat.cameraUsePhoto')}</Button>
          </>
        ) : (
          <Button type="button" variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
        )
      }
    >
      <div className="camera-stage">
        {taken ? (
          takenVideo ? (
            <video
              src={taken.url}
              controls
              playsInline
              aria-label={t('chat.cameraPreview')}
              onLoadedMetadata={(e) => fixInfiniteDuration(e.currentTarget)}
            />
          ) : (
            <img src={taken.url} alt={t('chat.cameraPreview')} />
          )
        ) : shownProblem ? (
          <p className="camera-problem" role="alert">
            {t(`chat.cameraProblem.${shownProblem === 'denied' && isIOS() ? 'deniedIos' : shownProblem}`)}
            {(shownProblem === 'empty' || shownProblem === 'failed') && (
              <Button type="button" variant="quiet" onClick={retry}>{t('chat.cameraRetry')}</Button>
            )}
          </p>
        ) : (
          <video
            ref={live}
            className={facing === 'user' ? 'is-mirrored' : undefined}
            muted
            playsInline
            autoPlay
            aria-label={t('chat.cameraViewfinder')}
          />
        )}
        {recording && (
          <span className="camera-timer" role="status">
            <span className="voice-recording-dot" aria-hidden="true" />
            {formatClock(elapsed)} / {formatClock(MAX_VIDEO_MS)}
            {locked && <span className="camera-locked">{t('chat.cameraLocked')}</span>}
          </span>
        )}
      </div>
      {!taken && (
        <>
          <div className="camera-controls">
            <span className="camera-side">{noMic && !shownProblem && <small>{t('chat.cameraNoMic')}</small>}</span>
            <button
              type="button"
              className={`camera-shutter${recording ? ' is-recording' : ''}${locked ? ' is-locked' : ''}`}
              disabled={!ready || shownProblem !== null}
              aria-label={shutterLabel}
              title={shutterLabel}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.preventDefault()
                e.currentTarget.setPointerCapture?.(e.pointerId)
                press(e.clientY ?? 0)
              }}
              onPointerMove={(e) => move(e.clientY ?? 0)}
              onPointerUp={release}
              onPointerCancel={cancelPress}
              onKeyDown={(e) => {
                if (!isShutterKey(e.key)) return
                e.preventDefault()
                if (!e.repeat) press(0)
              }}
              onKeyUp={(e) => {
                if (!isShutterKey(e.key)) return
                e.preventDefault()
                release()
              }}
            >
              <span aria-hidden="true" />
            </button>
            {cameras > 1 ? (
              <button
                type="button"
                className="icon-button camera-switch"
                disabled={recording}
                aria-label={t('chat.cameraSwitch')}
                title={t('chat.cameraSwitch')}
                onClick={switchCamera}
              >
                <SwitchCameraIcon />
              </button>
            ) : (
              // 占住右边的位置，快门留在正中间
              <span className="camera-switch" aria-hidden="true" />
            )}
          </div>
          {!shownProblem && <p className="camera-hint">{hint}</p>}
        </>
      )}
    </Dialog>
  )
}
