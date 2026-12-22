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
  /** 第几次开始录；到第几次为止的不要了（还在等麦克风时松手、取消、离开）。只有最新的、没不要的那次能录 */
  const attempt = useRef(0)
  const abandoned = useRef(0)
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
      abandoned.current = attempt.current
      return
    }
    reset()
    void current.stop().then((recording) => {
      if (recording.durationMs < MIN_VOICE_MS) setProblem('too_short')
      else onRecordedRef.current(recording)
    })
  }, [])

  const cancel = useCallback(() => {
    abandoned.current = attempt.current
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
    const my = ++attempt.current
    setProblem(null)
    setPhase('starting')
    let opened: VoiceRecorder
    try {
      opened = await VoiceRecorder.open()
    } catch (e) {
      if (my !== attempt.current) return
      setPhase('idle')
      const name = e instanceof DOMException ? e.name : ''
      setProblem(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no_mic' : 'failed')
      return
    }
    if (my !== attempt.current || abandoned.current >= my) {
      opened.cancel()
      if (my === attempt.current) setPhase('idle')
      return
    }
    recorder.current = opened
    opened.onTick = (ms, level) => {
      setElapsed(ms)
      setLevels((old) => [...old.slice(-(LIVE_BARS - 1)), level])
    }
    opened.onLimit = finish
    try {
      opened.start()
    } catch {
      // 录不起来：麦克风关掉，别一直开着
      opened.cancel()
      reset()
      setProblem('failed')
      return
    }
    setPhase('recording')
  }, [finish])

  // 离开会话、关掉页面：录了一半的扔掉，麦克风关掉；还在等授权的，拿到了也马上关
  useEffect(() => () => {
    abandoned.current = attempt.current
    recorder.current?.cancel()
  }, [])

  return { phase, elapsed, levels, problem, setProblem, start, finish, cancel }
}
