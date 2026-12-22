import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClipRecorder, type Clip } from './clipRecorder'

/** 假的录像机：什么时候出数据、什么时候说停好了都由测试控制 */
class HeldRecorder {
  static made: HeldRecorder[] = []
  static isTypeSupported = () => true
  mimeType = 'video/webm'
  state = 'inactive'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstart: ((e: { timeStamp: number }) => void) | null = null
  onstop: (() => void) | null = null
  constructor() {
    HeldRecorder.made.push(this)
  }
  start() {
    this.state = 'recording'
    this.onstart?.({ timeStamp: performance.now() })
  }
  stop() {
    this.state = 'inactive'
  }
  give(text: string) {
    this.ondataavailable?.({ data: new Blob([text]) })
  }
}

/** 预热好了的录像机；next() 开始录一段，返回那段用的假录像机 */
function ready() {
  const rec = new ClipRecorder({} as MediaStream, { videoBits: 1, audioBits: 1, prefix: 'video' })
  HeldRecorder.made[0].give('warm')
  return { rec, next: () => (rec.start(), HeldRecorder.made.at(-1)!) }
}
const size = (result: unknown) => (result as Clip).file.size

beforeEach(() => {
  HeldRecorder.made = []
  vi.stubGlobal('MediaRecorder', HeldRecorder)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ClipRecorder', () => {
  it('keeps two recordings apart when the first one finishes late', async () => {
    const { rec, next } = ready()
    const a = next()
    a.give('1')
    const first = rec.stop()
    const b = next()
    b.give('333')
    a.give('4444')
    a.onstop?.()
    expect(size(await first)).toBe(5)
    const second = rec.stop()
    b.onstop?.()
    expect(size(await second)).toBe(3)
  })

  it('keeps what was recorded when the encoder stops by itself', async () => {
    const { rec, next } = ready()
    const a = next()
    expect(rec.ended).toBe(false)
    a.give('12345')
    a.state = 'inactive'
    a.onstop?.()
    expect(rec.ended).toBe(true)
    expect(size(await rec.stop())).toBe(5)
    expect(rec.ended).toBe(false)
  })

  it('does not wait forever for an encoder that stopped without saying so', async () => {
    vi.useFakeTimers()
    const { rec, next } = ready()
    const a = next()
    a.give('12')
    a.state = 'inactive'
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(size(await stopped)).toBe(2)
  })

  it('throws away what is not kept', async () => {
    const { rec, next } = ready()
    next().give('12')
    expect(await rec.stop(false)).toBeNull()
  })
})
