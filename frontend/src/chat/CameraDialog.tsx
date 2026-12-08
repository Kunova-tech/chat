import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { SwitchCameraIcon } from '../ui/icons'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'

/** 录视频最长 2 分钟（720p、约 1.3 Mbps，2 分钟约 20 MB，不超过附件的 25 MB） */
const MAX_VIDEO_MS = 120_000
const VIDEO_BITS = 1_200_000
const AUDIO_BITS = 64_000

type Mode = 'photo' | 'video'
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

/**
 * 拍照 / 录视频。取景 → 拍（或录）→ 先看一眼：「重拍」或「用这张 / 用这段」。
 * 用了就交给 onUse，放进输入框的附件里（和选的文件一样上传，可以再打字一起发）。
 * 弹窗放在输入框的 <form> 里，所以里面的按钮都写 type="button"，不然一点就把消息发出去了。
 * 关掉弹窗、切换前后摄像头、拍照和录像之间切换时都会关掉摄像头再重新打开。
 */
export function CameraDialog({ open, onClose, onUse, defaultFacing = 'user' }: {
  open: boolean
  onClose: () => void
  onUse: (file: File) => void
  defaultFacing?: Facing
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<Mode>('photo')
  const [facing, setFacing] = useState<Facing>(defaultFacing)
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [ready, setReady] = useState(false)
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [taken, setTaken] = useState<Taken | null>(null)
  const [cameras, setCameras] = useState(0)
  // 「再试一次」时加一，让摄像头重新打开
  const [attempt, setAttempt] = useState(0)
  const live = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const timer = useRef<number | undefined>(undefined)

  // 局域网 IP、老浏览器：根本拿不到摄像头，直接说原因
  const support = open ? cameraSupport() : 'ok'
  const shownProblem: CameraProblem | null = support !== 'ok' ? support : problem

  // 打开摄像头（录像时连麦克风一起）；已经拍好在预览时不开。ready、problem 在换模式、换摄像头、重拍的地方清掉
  useEffect(() => {
    if (!open || taken || cameraSupport() !== 'ok') return
    let cancelled = false
    let cooling = () => {}
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: mode === 'video',
      })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((track) => track.stop())
          return
        }
        stream.current = s
        if (live.current) {
          live.current.srcObject = s
          void live.current.play().catch(() => undefined)
        }
        // 录像：编码器第一次启动要好几秒，这期间录的什么都没有。先开一个丢掉的录制预热，出了第一块数据才让点「开始录」
        if (mode === 'video') warmUp(s, () => !cancelled && setReady(true), (stop) => (cooling = stop))
        else setReady(true)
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
  }, [open, facing, mode, taken, attempt])

  /** 关掉弹窗：录了一半的扔掉，预览地址释放，下次打开从拍照开始 */
  const close = () => {
    stopRecording(false)
    if (taken) URL.revokeObjectURL(taken.url)
    setTaken(null)
    restart()
    setMode('photo')
    onClose()
  }

  /** 摄像头要重新打开（换模式、换摄像头、重拍）：先当没准备好，旧的问题清掉 */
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

  /** startedAt：点「开始录」那一下的时间（事件的 timeStamp，和 performance.now 同一个起点） */
  const startRecording = (startedAt: number) => {
    const s = stream.current
    if (!s || typeof MediaRecorder === 'undefined') {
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
    recorder.current = r
    r.start(1000)
    setElapsed(0)
    setRecording(true)
    timer.current = window.setInterval(() => {
      const ms = performance.now() - startedAt
      setElapsed(ms)
      if (ms >= MAX_VIDEO_MS) stopRecording(true)
    }, 250)
  }

  /** keep：停下后要不要留下录好的那段 */
  function stopRecording(keep: boolean) {
    window.clearInterval(timer.current)
    const r = recorder.current
    recorder.current = null
    setRecording(false)
    if (!r) return
    if (!keep) r.onstop = null
    if (r.state !== 'inactive') r.stop()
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
    setMode('photo')
    onClose()
  }

  const switchCamera = () => {
    restart()
    setFacing((f) => (f === 'user' ? 'environment' : 'user'))
  }

  return (
    <Dialog
      open={open}
      title={mode === 'photo' ? t('chat.cameraTitlePhoto') : t('chat.cameraTitleVideo')}
      onClose={close}
      className="camera-dialog"
      actions={
        taken ? (
          <>
            <Button type="button" variant="quiet" onClick={retake}>
              {mode === 'photo' ? t('chat.cameraRetake') : t('chat.cameraRerecord')}
            </Button>
            <Button type="button" onClick={use}>{mode === 'photo' ? t('chat.cameraUsePhoto') : t('chat.cameraUseVideo')}</Button>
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
          mode === 'photo' ? (
            <img src={taken.url} alt={t('chat.cameraPreview')} />
          ) : (
            <video
              src={taken.url}
              controls
              playsInline
              aria-label={t('chat.cameraPreview')}
              onLoadedMetadata={(e) => fixInfiniteDuration(e.currentTarget)}
            />
          )
        ) : shownProblem ? (
          <p className="camera-problem" role="alert">
            {t(`chat.cameraProblem.${shownProblem}`)}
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
          </span>
        )}
      </div>
      {!taken && (
        <div className="camera-controls">
          <div className="camera-modes" role="radiogroup" aria-label={t('chat.cameraMode')}>
            {(['photo', 'video'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                className={mode === m ? 'is-active' : undefined}
                disabled={recording}
                onClick={() => {
                  if (m === mode) return
                  restart()
                  setMode(m)
                }}
              >
                {m === 'photo' ? t('chat.cameraPhoto') : t('chat.cameraVideo')}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`camera-shutter is-${mode}${recording ? ' is-recording' : ''}`}
            disabled={!ready || shownProblem !== null}
            aria-label={mode === 'photo' ? t('chat.cameraShoot') : recording ? t('chat.cameraStop') : t('chat.cameraRecord')}
            title={mode === 'photo' ? t('chat.cameraShoot') : recording ? t('chat.cameraStop') : t('chat.cameraRecord')}
            onClick={(e) => {
              if (mode === 'photo') shoot()
              else if (recording) stopRecording(true)
              else startRecording(e.timeStamp)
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
      )}
    </Dialog>
  )
}
