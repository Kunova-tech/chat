import { afterEach, describe, expect, it, vi } from 'vitest'
import { isDeadSilent } from './micSilence'

// 假的 AudioContext：分析器每次给出 level 大小的采样
function fakeAudio(level: number, state = 'running') {
  class FakeContext {
    state = state
    resume = vi.fn(async () => undefined)
    close = vi.fn(async () => undefined)
    createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: (a: Float32Array) => a.fill(level) })
    createMediaStreamSource = () => ({ connect: () => undefined })
  }
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('MediaStream', class {})
}

const track = {} as MediaStreamTrack

afterEach(() => vi.unstubAllGlobals())

describe('isDeadSilent', () => {
  it('a microphone that only gives what is left after the phone zeroed it (vivo, about 1e-6) is dead', async () => {
    fakeAudio(5e-6)
    expect(await isDeadSilent(track, 250)).toBe(true)
  })

  it('a quiet room still has a noise floor: not dead', async () => {
    fakeAudio(0.01)
    expect(await isDeadSilent(track, 250)).toBe(false)
  })

  it('cannot listen (no AudioContext, or the page may not play sound): treated as fine', async () => {
    vi.stubGlobal('AudioContext', undefined)
    expect(await isDeadSilent(track, 250)).toBe(false)
    fakeAudio(0, 'suspended')
    expect(await isDeadSilent(track, 250)).toBe(false)
  })
})
