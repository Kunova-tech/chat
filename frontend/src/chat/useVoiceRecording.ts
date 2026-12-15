import { useCallback, useEffect, useRef, useState } from 'react'
import { MIN_VOICE_MS, VoiceRecorder, voiceSupport, type Recording } from './voice'

/** 录音出的问题，显示在输入框下面 */
export type VoiceProblem = 'insecure' | 'unsupported' | 'denied' | 'no_mic' | 'too_short' | 'hold' | 'failed'

export type VoicePhase = 'idle' | 'starting' | 'recording'

/** 录音时竖条最多显示几根（最新的在右边） */
const LIVE_BARS = 40

/**
 * 输入框里的录音：start() 拿麦克风开始录，finish() 停下交给 onRecorded，cancel() 扔掉。
 * 还在等麦克风（第一次会弹授权）时就 finish / cancel 了：拿到麦克风后马上关掉，什么也不发。
 */
export function useVoiceRecording(onRecorded: (recording: Recording) => void) {
  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [levels, setLevels] = useState<number[]>([])
  const [problem, setProblem] = useState<VoiceProblem | null>(null)
  const recorder = useRef<VoiceRecorder | null>(null)
  /** 还在等麦克风时用户已经松手或取消了 */
  const abandoned = useRef(false)
  const onRecordedRef = useRef(onRecorded)
  useEffect(() => {
    onRecordedRef.current = onRecorded
  })

  const reset = () => {
    recorder.current = null
    setPhase('idle')
    setElapsed(0)
    setLevels([])
  }

  const finish = useCallback(() => {
    const current = recorder.current
    if (!current) {
      abandoned.current = true
      return
    }
    reset()
    void current.stop().then((recording) => {
      if (recording.durationMs < MIN_VOICE_MS) setProblem('too_short')
      else onRecordedRef.current(recording)
    })
  }, [])

  const cancel = useCallback(() => {
    abandoned.current = true
    recorder.current?.cancel()
    reset()
  }, [])

  const start = useCallback(async () => {
    const support = voiceSupport()
    if (support !== 'ok') {
      setProblem(support)
      return
    }
    if (recorder.current) return
    abandoned.current = false
    setProblem(null)
    setPhase('starting')
    let opened: VoiceRecorder
    try {
      opened = await VoiceRecorder.open()
    } catch (e) {
      setPhase('idle')
      const name = e instanceof DOMException ? e.name : ''
      setProblem(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no_mic' : 'failed')
      return
    }
    if (abandoned.current) {
      opened.cancel()
      setPhase('idle')
      return
    }
    recorder.current = opened
    opened.onTick = (ms, level) => {
      setElapsed(ms)
      setLevels((old) => [...old.slice(-(LIVE_BARS - 1)), level])
    }
    opened.onLimit = finish
    opened.start()
    setPhase('recording')
  }, [finish])

  // 离开会话、关掉页面：录了一半的扔掉，麦克风关掉
  useEffect(() => () => recorder.current?.cancel(), [])

  return { phase, elapsed, levels, problem, setProblem, start, finish, cancel }
}
