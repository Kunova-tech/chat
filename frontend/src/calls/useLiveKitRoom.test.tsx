import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JoinInfo } from '../api/types'

// 假的 livekit-client：记下每个 Room 连了哪里、开了什么
const lk = vi.hoisted(() => {
  type Handler = (...args: unknown[]) => void
  class FakeMic {
    isMuted = false
    mediaStreamTrack = {}
    restartTrack = vi.fn(async (_options: unknown) => undefined)
  }
  class FakeCam {
    processor: { name: string } | undefined
    getProcessor = () => this.processor
    setProcessor = vi.fn(async (p: { name: string }) => {
      this.processor = p
    })
    stopProcessor = vi.fn(async () => {
      this.processor = undefined
    })
  }
  class FakeLocal {
    /** 开麦克风要等它（测试里换成没完成的 Promise，模拟麦克风还没开好） */
    static micGate: Promise<unknown> = Promise.resolve()
    /** 测试里设了才有麦克风（默认没有，和还没开麦克风一样） */
    mic: FakeMic | undefined
    /** 开了摄像头才有 */
    cam: FakeCam | undefined
    identity = 'me'
    name = 'Me'
    isSpeaking = false
    isMicrophoneEnabled = false
    isCameraEnabled = false
    isScreenShareEnabled = false
    getTrackPublication = (source: string) =>
      source === 'microphone' && this.mic ? { track: this.mic } : source === 'camera' && this.cam ? { track: this.cam } : undefined
    setMicrophoneEnabled = vi.fn(async (on: boolean) => {
      await FakeLocal.micGate
      this.isMicrophoneEnabled = on
    })
    setCameraEnabled = vi.fn(async (on: boolean) => {
      this.isCameraEnabled = on
      if (on) this.cam ??= new FakeCam()
    })
    setScreenShareEnabled = vi.fn(async () => undefined)
  }
  class FakeRoom {
    static all: FakeRoom[] = []
    static getLocalDevices = vi.fn(async (kind: string) =>
      kind === 'audioinput'
        ? [{ deviceId: 'default', label: 'Default', kind }, { deviceId: 'headset', label: 'Headset', kind }]
        : [{ deviceId: 'speakers', label: '', kind }],
    )
    active = new Map<string, string>([['audioinput', 'default']])
    getActiveDevice = (kind: string) => this.active.get(kind)
    switchActiveDevice = vi.fn(async (kind: string, id: string) => {
      this.active.set(kind, id)
      return true
    })
    handlers = new Map<string, Handler[]>()
    localParticipant = new FakeLocal()
    remoteParticipants = new Map()
    connect = vi.fn(async (_url: string, _token: string) => undefined)
    disconnect = vi.fn(async () => undefined)
    startAudio = vi.fn(async () => undefined)
    constructor() {
      FakeRoom.all.push(this)
    }
    on(event: string, fn: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn])
      return this
    }
    emit(event: string, ...args: unknown[]) {
      this.handlers.get(event)?.forEach((fn) => fn(...args))
    }
  }
  return { FakeRoom, FakeMic, FakeLocal, FakeCam }
})

vi.mock('livekit-client', () => ({
  ConnectionQuality: { Lost: 'lost' },
  Room: lk.FakeRoom,
  RoomEvent: new Proxy({}, { get: (_, name) => String(name) }),
  Track: { Source: { Camera: 'camera', ScreenShare: 'screen_share', Microphone: 'microphone' }, Kind: { Audio: 'audio' } },
  DisconnectReason: { ROOM_DELETED: 5, PARTICIPANT_REMOVED: 4, DUPLICATE_IDENTITY: 2 },
}))
// 美颜：jsdom 里没有 WebGL，换成假的处理器，记下 onSlow 好在测试里调
const beautyMock = vi.hoisted(() => ({ onSlow: undefined as undefined | (() => void) }))
vi.mock('./beauty', async (original) => ({
  ...(await original<typeof import('./beauty')>()),
  beautySupported: () => true,
  createBeautyProcessor: ({ onSlow }: { onSlow: () => void }) => {
    beautyMock.onSlow = onSlow
    return { name: 'beauty' }
  },
}))
vi.mock('./micSilence', () => ({ isDeadSilent: vi.fn(async () => false) }))
vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: vi.fn(), declineCall: vi.fn(), leaveCall: vi.fn() }))

import { joinCall } from '../api/calls'
import { useCallStore } from './callStore'
import { isDeadSilent } from './micSilence'
import { useLiveKitRoom } from './useLiveKitRoom'

const info = (kind: JoinInfo['kind']): JoinInfo => ({ callId: 'k1', conversationId: 'c1', kind, livekitUrl: 'ws://localhost:7880', token: 'tok' })

beforeEach(() => {
  lk.FakeRoom.all = []
  vi.clearAllMocks()
  vi.mocked(isDeadSilent).mockResolvedValue(false)
  lk.FakeLocal.micGate = Promise.resolve()
  localStorage.clear()
})

/** 安卓上 Chromium 列出的三个麦克风 */
const androidInputs = async (kind: string) =>
  kind === 'audioinput'
    ? [
        { deviceId: 'default', label: 'Default', kind },
        { deviceId: 'sp', label: 'Speakerphone', kind },
        { deviceId: 'ear', label: 'Headset earpiece', kind },
      ]
    : []

const opts = (deviceId: string, echoCancellation: boolean) => ({
  deviceId: { exact: deviceId },
  echoCancellation,
  noiseSuppression: true,
  autoGainControl: true,
})

describe('useLiveKitRoom', () => {
  describe('beauty filter', () => {
    it('is off the first time; turning it on puts the processor on the camera and is remembered', async () => {
      const { result } = renderHook(() => useLiveKitRoom(info('video')))
      await waitFor(() => expect(result.current.camOn).toBe(true))
      const cam = lk.FakeRoom.all[0]!.localParticipant.cam!
      expect(result.current.beautyOn).toBe(false)
      expect(cam.setProcessor).not.toHaveBeenCalled()

      act(() => result.current.toggleBeauty())
      await waitFor(() => expect(cam.setProcessor).toHaveBeenCalledTimes(1))
      expect(result.current.beautyOn).toBe(true)
      expect(localStorage.getItem('chat.calls.beauty')).toBe('1')

      act(() => result.current.toggleBeauty())
      await waitFor(() => expect(cam.stopProcessor).toHaveBeenCalledTimes(1))
      expect(localStorage.getItem('chat.calls.beauty')).toBe('0')
    })

    it('when it was on last time, it goes on as soon as the camera is published', async () => {
      localStorage.setItem('chat.calls.beauty', '1')
      const { result } = renderHook(() => useLiveKitRoom(info('video')))
      await waitFor(() => expect(result.current.camOn).toBe(true))
      expect(result.current.beautyOn).toBe(true)
      const room = lk.FakeRoom.all[0]!
      act(() => room.emit('LocalTrackPublished', { source: 'camera' }))
      await waitFor(() => expect(room.localParticipant.cam!.setProcessor).toHaveBeenCalledTimes(1))
      // 麦克风发布不管
      act(() => room.emit('LocalTrackPublished', { source: 'microphone' }))
      expect(room.localParticipant.cam!.setProcessor).toHaveBeenCalledTimes(1)
    })

    it('a device that is too slow turns it off, says so, and does not turn it on next time', async () => {
      localStorage.setItem('chat.calls.beauty', '1')
      const { result } = renderHook(() => useLiveKitRoom(info('video')))
      await waitFor(() => expect(result.current.camOn).toBe(true))
      const room = lk.FakeRoom.all[0]!
      act(() => room.emit('LocalTrackPublished', { source: 'camera' }))
      await waitFor(() => expect(room.localParticipant.cam!.processor).toBeDefined())

      act(() => beautyMock.onSlow!())
      await waitFor(() => expect(room.localParticipant.cam!.stopProcessor).toHaveBeenCalled())
      expect(result.current.beautyOn).toBe(false)
      expect(result.current.beautySlow).toBe(true)
      expect(localStorage.getItem('chat.calls.beauty')).toBe('0')
    })
  })

  it('connects once with the join ticket, voice only turns on the microphone', async () => {
    const { result, rerender } = renderHook(() => useLiveKitRoom(info('voice')))
    expect(result.current.state).toBe('connecting')
    await waitFor(() => expect(result.current.state).toBe('connected'))
    rerender()
    expect(lk.FakeRoom.all).toHaveLength(1)
    const room = lk.FakeRoom.all[0]!
    expect(room.connect).toHaveBeenCalledWith('ws://localhost:7880', 'tok')
    await waitFor(() => expect(result.current.micOn).toBe(true))
    expect(room.localParticipant.setCameraEnabled).not.toHaveBeenCalled()
    expect(result.current.participants.map((p) => p.userId)).toEqual(['me'])
  })

  it('someone whose microphone was opened twice is shown by the newest one', async () => {
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    const room = lk.FakeRoom.all[0]!
    // 安卓 App 网络不好时重开过麦克风：旧的那条没人管了，一直算「开着」
    const mics = [{ source: 'microphone', isMuted: false }, { source: 'microphone', isMuted: false }]
    room.remoteParticipants.set('u2', {
      identity: 'u2', name: 'Hong Soon', isSpeaking: false,
      getTrackPublications: () => mics,
      getTrackPublication: (source: string) => mics.find((m) => m.source === source),
    })
    act(() => room.emit('ParticipantConnected'))
    const micOn = () => result.current.participants.find((p) => p.userId === 'u2')?.micOn
    await waitFor(() => expect(micOn()).toBe(true))
    mics[1]!.isMuted = true
    act(() => room.emit('TrackMuted'))
    await waitFor(() => expect(micOn()).toBe(false))
  })

  it('a video call turns the camera on as well', async () => {
    const { result } = renderHook(() => useLiveKitRoom(info('video')))
    await waitFor(() => expect(result.current.camOn).toBe(true))
  })

  it('a dropped connection is failed; retry reconnects with the same ticket and never joins again', async () => {
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    act(() => lk.FakeRoom.all[0]!.emit('Disconnected', undefined))
    expect(result.current.state).toBe('failed')
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.state).toBe('connected'))
    expect(lk.FakeRoom.all).toHaveLength(2)
    expect(lk.FakeRoom.all[1]!.connect).toHaveBeenCalledWith('ws://localhost:7880', 'tok')
    expect(joinCall).not.toHaveBeenCalled()
  })

  it('the room being deleted closes the call screen without leaving', async () => {
    useCallStore.setState({ current: { joinInfo: info('voice'), minimized: false } })
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    act(() => lk.FakeRoom.all[0]!.emit('Disconnected', 5))
    expect(useCallStore.getState().current).toBeNull()
  })

  it('leave disconnects without turning into failed', async () => {
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    act(() => result.current.leave())
    act(() => lk.FakeRoom.all[0]!.emit('Disconnected', 1))
    expect(lk.FakeRoom.all[0]!.disconnect).toHaveBeenCalled()
    expect(result.current.state).toBe('connected')
  })

  it('lists microphones and speakers (no permission prompt), shows the active one and switches', async () => {
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    const mics = await result.current.devices('audioinput')
    expect(lk.FakeRoom.getLocalDevices).toHaveBeenCalledWith('audioinput', false)
    expect(mics).toEqual([{ id: 'default', label: 'Default' }, { id: 'headset', label: 'Headset' }])
    // 没有名字的设备原样给界面，界面自己起「设备 1」这样的名字
    expect(await result.current.devices('audiooutput')).toEqual([{ id: 'speakers', label: '' }])
    expect(result.current.activeDevice('audioinput')).toBe('default')
    act(() => result.current.switchDevice('audioinput', 'headset'))
    await waitFor(() => expect(result.current.activeDevice('audioinput')).toBe('headset'))
    expect(lk.FakeRoom.all[0]!.switchActiveDevice).toHaveBeenCalledWith('audioinput', 'headset')
  })

  it('a device that cannot be opened shows as a media error', async () => {
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    const busy = Object.assign(new Error('busy'), { name: 'NotReadableError' })
    lk.FakeRoom.all[0]!.switchActiveDevice.mockRejectedValueOnce(busy)
    act(() => result.current.switchDevice('audioinput', 'headset'))
    await waitFor(() => expect(result.current.mediaError).toBe(busy))
  })

  it('speaker / earpiece on Android goes through the Speakerphone and Headset earpiece inputs Chromium lists', async () => {
    lk.FakeRoom.getLocalDevices.mockImplementation(async (kind: string) =>
      kind === 'audioinput'
        ? [
            { deviceId: 'default', label: 'Default', kind },
            { deviceId: 'sp', label: 'Speakerphone', kind },
            { deviceId: 'ear', label: 'Headset earpiece', kind },
          ]
        : [],
    )
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    const room = lk.FakeRoom.all[0]!
    expect(await result.current.routeSpeaker(true)).toBe(true)
    expect(room.switchActiveDevice).toHaveBeenLastCalledWith('audioinput', 'sp')
    expect(await result.current.routeSpeaker(false)).toBe(true)
    expect(room.switchActiveDevice).toHaveBeenLastCalledWith('audioinput', 'ear')
  })

  it('with a microphone open, speaker / earpiece reopens it on that input with echo cancellation', async () => {
    lk.FakeRoom.getLocalDevices.mockImplementation(androidInputs)
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.micOn).toBe(true))
    const mic = new lk.FakeMic()
    lk.FakeRoom.all[0]!.localParticipant.mic = mic
    expect(await result.current.routeSpeaker(true)).toBe(true)
    expect(mic.restartTrack).toHaveBeenLastCalledWith(opts('sp', true))
    expect(await result.current.routeSpeaker(false)).toBe(true)
    expect(mic.restartTrack).toHaveBeenLastCalledWith(opts('ear', true))
    expect(localStorage.getItem('chat.calls.speakerNoAec')).toBeNull()
  })

  it('a speaker microphone the phone silences (vivo) is reopened without echo cancellation, and remembered', async () => {
    lk.FakeRoom.getLocalDevices.mockImplementation(androidInputs)
    vi.mocked(isDeadSilent).mockResolvedValue(true)
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.micOn).toBe(true))
    const mic = new lk.FakeMic()
    lk.FakeRoom.all[0]!.localParticipant.mic = mic
    await result.current.routeSpeaker(true)
    expect(mic.restartTrack.mock.calls.map((c) => c[0])).toEqual([opts('sp', true), opts('sp', false)])
    // 听筒还用回声消除；再切扩音直接不用，不再测
    await result.current.routeSpeaker(false)
    expect(mic.restartTrack).toHaveBeenLastCalledWith(opts('ear', true))
    mic.restartTrack.mockClear()
    vi.mocked(isDeadSilent).mockClear()
    await result.current.routeSpeaker(true)
    expect(mic.restartTrack.mock.calls.map((c) => c[0])).toEqual([opts('sp', false)])
    expect(isDeadSilent).not.toHaveBeenCalled()
  })

  it('earpiece is never checked, and a muted microphone is checked when it is turned back on', async () => {
    lk.FakeRoom.getLocalDevices.mockImplementation(androidInputs)
    vi.mocked(isDeadSilent).mockResolvedValue(true)
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.micOn).toBe(true))
    const lp = lk.FakeRoom.all[0]!.localParticipant
    const mic = new lk.FakeMic()
    lp.mic = mic
    await result.current.routeSpeaker(false)
    expect(isDeadSilent).not.toHaveBeenCalled()
    // 静音时切扩音：听不出来，不改
    act(() => result.current.toggleMic())
    await waitFor(() => expect(result.current.micOn).toBe(false))
    mic.isMuted = true
    await result.current.routeSpeaker(true)
    expect(mic.restartTrack).toHaveBeenLastCalledWith(opts('sp', true))
    // 开麦克风后再听，被清零了就不用回声消除
    lp.setMicrophoneEnabled.mockImplementationOnce(async (on: boolean) => {
      lp.isMicrophoneEnabled = on
      mic.isMuted = !on
    })
    act(() => result.current.toggleMic())
    await waitFor(() => expect(mic.restartTrack).toHaveBeenLastCalledWith(opts('sp', false)))
    expect(localStorage.getItem('chat.calls.speakerNoAec')).toBe('1')
  })

  it('a route chosen before the microphone is on is applied once it is (video calls start on speaker)', async () => {
    lk.FakeRoom.getLocalDevices.mockImplementation(androidInputs)
    let releaseMic = () => {}
    lk.FakeLocal.micGate = new Promise<void>((resolve) => (releaseMic = resolve))
    const { result } = renderHook(() => useLiveKitRoom(info('video')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    const room = lk.FakeRoom.all[0]!
    expect(await result.current.routeSpeaker(true)).toBe(true)
    expect(room.switchActiveDevice).toHaveBeenLastCalledWith('audioinput', 'sp')
    const mic = new lk.FakeMic()
    room.localParticipant.mic = mic
    act(() => releaseMic())
    await waitFor(() => expect(mic.restartTrack).toHaveBeenLastCalledWith(opts('sp', true)))
  })

  it('without those inputs it says so, and the shell switches instead', async () => {
    lk.FakeRoom.getLocalDevices.mockImplementation(async (kind: string) => [{ deviceId: 'default', label: 'Default', kind }])
    const { result } = renderHook(() => useLiveKitRoom(info('voice')))
    await waitFor(() => expect(result.current.state).toBe('connected'))
    expect(await result.current.routeSpeaker(true)).toBe(false)
    expect(lk.FakeRoom.all[0]!.switchActiveDevice).not.toHaveBeenCalled()
  })
})
