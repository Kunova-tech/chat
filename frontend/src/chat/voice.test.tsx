import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../api/types'
import { useVoiceRecording } from './useVoiceRecording'
import { compressWaveform, expandWaveform, formatClock, voiceFileName, VoiceRecorder, type Recording } from './voice'
import { VoicePlayer } from './VoicePlayer'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('voice helpers', () => {
  it('formatClock writes minutes and seconds', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(7_400)).toBe('0:07')
    expect(formatClock(65_000)).toBe('1:05')
    expect(formatClock(120_000)).toBe('2:00')
  })

  it('compressWaveform: scales to the loudest bar, one digit per bar', () => {
    const levels = [0, 0.1, 0.2, 0.4, 0.2, 0.1, 0, 0]
    const wave = compressWaveform(levels, 4)
    expect(wave).toHaveLength(4)
    expect(wave).toMatch(/^[0-9]{4}$/)
    expect(Math.max(...[...wave].map(Number))).toBe(9)
    expect(compressWaveform([], 5)).toBe('00000')
    expect(compressWaveform([0, 0, 0], 3)).toBe('000')
  })

  it('expandWaveform: stretches the stored digits, falls back to a gentle row without one', () => {
    expect(expandWaveform('09', 4)).toEqual([0, 0, 1, 1])
    const fallback = expandWaveform(null, 6)
    expect(fallback).toHaveLength(6)
    expect(fallback.every((h) => h > 0 && h < 1)).toBe(true)
    expect(expandWaveform('abc', 3)).toHaveLength(3)
  })

  it('voiceFileName follows the recorded format', () => {
    expect(voiceFileName('audio/webm')).toBe('voice.webm')
    expect(voiceFileName('audio/mp4')).toBe('voice.m4a')
    expect(voiceFileName('audio/ogg')).toBe('voice.ogg')
  })
})

/** 假的录音：open 什么时候成功由测试控制 */
function fakeRecorder(durationMs: number) {
  const recorder = {
    onTick: null as ((ms: number, level: number) => void) | null,
    onLimit: null as (() => void) | null,
    start: vi.fn(),
    cancel: vi.fn(),
    stop: vi.fn(async (): Promise<Recording> => ({
      blob: new Blob(['x'], { type: 'audio/webm' }),
      mimeType: 'audio/webm',
      durationMs,
      waveform: '0123',
    })),
  }
  let resolve!: (r: VoiceRecorder) => void
  vi.spyOn(VoiceRecorder, 'open').mockImplementation(
    () => new Promise((r) => (resolve = r as (r: VoiceRecorder) => void)),
  )
  return { recorder, open: () => resolve(recorder as unknown as VoiceRecorder) }
}

function secureBrowser() {
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('MediaRecorder', class {})
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
}

describe('useVoiceRecording', () => {
  it('records, then hands the recording over when finished', async () => {
    secureBrowser()
    const { recorder, open } = fakeRecorder(3_000)
    const done = vi.fn()
    const { result } = renderHook(() => useVoiceRecording(done))
    act(() => void result.current.start())
    expect(result.current.phase).toBe('starting')
    await act(async () => open())
    expect(result.current.phase).toBe('recording')
    expect(recorder.start).toHaveBeenCalled()
    act(() => recorder.onTick?.(1_500, 0.5))
    expect(result.current.elapsed).toBe(1_500)
    expect(result.current.levels).toEqual([0.5])
    await act(async () => result.current.finish())
    expect(result.current.phase).toBe('idle')
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ durationMs: 3_000, waveform: '0123' }))
  })

  it('drops recordings under a second', async () => {
    secureBrowser()
    const { open } = fakeRecorder(400)
    const done = vi.fn()
    const { result } = renderHook(() => useVoiceRecording(done))
    act(() => void result.current.start())
    await act(async () => open())
    await act(async () => result.current.finish())
    expect(done).not.toHaveBeenCalled()
    expect(result.current.problem).toBe('too_short')
  })

  it('letting go while the microphone is still opening sends nothing and closes it', async () => {
    secureBrowser()
    const { recorder, open } = fakeRecorder(3_000)
    const done = vi.fn()
    const { result } = renderHook(() => useVoiceRecording(done))
    act(() => void result.current.start())
    act(() => result.current.finish())
    await act(async () => open())
    expect(result.current.phase).toBe('idle')
    expect(recorder.start).not.toHaveBeenCalled()
    expect(recorder.cancel).toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
  })

  it('leaving while the microphone is still opening closes it and never records', async () => {
    secureBrowser()
    const { recorder, open } = fakeRecorder(3_000)
    const done = vi.fn()
    const { result, unmount } = renderHook(() => useVoiceRecording(done))
    act(() => void result.current.start())
    unmount()
    await act(async () => open())
    expect(recorder.start).not.toHaveBeenCalled()
    expect(recorder.cancel).toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
  })

  it('cancelling and starting again uses only the second microphone', async () => {
    secureBrowser()
    const first = fakeRecorder(3_000)
    const { result } = renderHook(() => useVoiceRecording(vi.fn()))
    act(() => void result.current.start())
    act(() => result.current.cancel())
    const second = fakeRecorder(3_000)
    act(() => void result.current.start())
    await act(async () => first.open())
    expect(first.recorder.start).not.toHaveBeenCalled()
    expect(first.recorder.cancel).toHaveBeenCalled()
    expect(result.current.phase).toBe('starting')
    await act(async () => second.open())
    expect(second.recorder.start).toHaveBeenCalled()
    expect(result.current.phase).toBe('recording')
  })

  it('closes the microphone and says so when recording cannot start', async () => {
    secureBrowser()
    const { recorder, open } = fakeRecorder(3_000)
    recorder.start.mockImplementation(() => {
      throw new DOMException('no', 'NotSupportedError')
    })
    const { result } = renderHook(() => useVoiceRecording(vi.fn()))
    act(() => void result.current.start().catch(() => undefined))
    await act(async () => open())
    expect(recorder.cancel).toHaveBeenCalled()
    expect(result.current).toMatchObject({ phase: 'idle', problem: 'failed' })
  })

  it('explains why on an insecure address (LAN IP) and when access is blocked', async () => {
    vi.stubGlobal('isSecureContext', false)
    const { result } = renderHook(() => useVoiceRecording(vi.fn()))
    await act(async () => result.current.start())
    expect(result.current.problem).toBe('insecure')

    secureBrowser()
    vi.spyOn(VoiceRecorder, 'open').mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    await act(async () => result.current.start())
    expect(result.current.problem).toBe('denied')
    expect(result.current.phase).toBe('idle')
  })
})

describe('VoicePlayer', () => {
  const voice: Attachment = {
    id: 'a1',
    fileName: 'voice.webm',
    mimeType: 'audio/webm',
    size: 1000,
    width: null,
    height: null,
    image: false,
    thumbnail: false,
    durationMs: 12_000,
    waveform: '0123456789',
  }

  it('shows the length, downloads on first play and plays it as audio', async () => {
    const fetchMock = vi.fn(async () => new Response(new Blob(['abc'])))
    vi.stubGlobal('fetch', fetchMock)
    URL.createObjectURL = vi.fn(() => 'blob:voice')
    URL.revokeObjectURL = vi.fn()
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    render(<VoicePlayer attachment={voice} />)
    expect(screen.getByText('0:12')).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Voice message position' })).toHaveAttribute('aria-valuemax', '12')
    expect(fetchMock).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Play voice message' }))
    await waitFor(() => expect(play).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith('/api/files/a1', expect.anything())
    // 按记下的类型包一层再放
    const blob = (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls[0][0] as Blob
    expect(blob.type).toBe('audio/webm')
  })
})
