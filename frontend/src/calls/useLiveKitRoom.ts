// 连 LiveKit 房间。整个前端只有这个文件 import livekit-client（测试里 mock 掉它）
import { useEffect, useRef, useState } from 'react'
import {
  ConnectionQuality,
  DisconnectReason,
  Room,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type LocalParticipant,
  type LocalTrackPublication,
  type LocalVideoTrack,
  type Participant,
  type RemoteTrack,
} from 'livekit-client'
import type { JoinInfo } from '../api/types'
import { livekitUrlFor, useCallStore } from './callStore'
import { isDeadSilent } from './micSilence'
import { beautySupported, createBeautyProcessor, loadBeautyPref, saveBeautyPref } from './beauty'

export type RoomState = 'connecting' | 'connected' | 'reconnecting' | 'failed'

/** 能放进 <video> 的画面（LiveKit 的 Track 有这两个方法），界面不用知道 LiveKit */
export interface MediaTrackHandle {
  attach(element: HTMLMediaElement): HTMLMediaElement
  detach(element: HTMLMediaElement): unknown
}

export interface CallParticipant {
  /** LiveKit 的 identity 就是用户 id */
  userId: string
  name: string
  speaking: boolean
  /** 摄像头画面；关着摄像头时没有 */
  videoTrack?: MediaTrackHandle
  /** 共享的屏幕 */
  screenTrack?: MediaTrackHandle
  isLocal: boolean
  /** 麦克风开着（名字旁边的小麦克风图标）；不知道时是 undefined */
  micOn?: boolean
  /** LiveKit 说他的网络断了（人还没被移出房间） */
  lost?: boolean
}

/** 电脑上可以换的声音设备：麦克风、声音从哪里出来 */
export type AudioDeviceKind = 'audioinput' | 'audiooutput'

export interface AudioDevice {
  id: string
  /** 设备名；浏览器没给名字时是空字符串 */
  label: string
}

export interface LiveKitRoom {
  state: RoomState
  participants: CallParticipant[]
  micOn: boolean
  camOn: boolean
  sharing: boolean
  /** 连不上的原因（state 为 failed 时） */
  error: unknown
  /** 麦克风、摄像头、共享屏幕打不开的原因：通话照常，界面上提示怎么开权限 */
  mediaError: unknown
  toggleMic(): void
  toggleCam(): void
  switchCamera(): void
  toggleShare(): void
  /** 这个浏览器能不能开美颜（不能时不显示按钮） */
  beautySupported: boolean
  /** 美颜开着（记在这台设备上，摄像头关着时也记着，开摄像头就用上） */
  beautyOn: boolean
  /** 这次通话里设备处理不过来，美颜被自动关掉了（界面上提示一下） */
  beautySlow: boolean
  toggleBeauty(): void
  /** 这台电脑上有哪些麦克风 / 声音输出（只看已有权限能看到的，不再弹权限框） */
  devices(kind: AudioDeviceKind): Promise<AudioDevice[]>
  /** 现在用的是哪个设备（没连上或浏览器没说时是 undefined） */
  activeDevice(kind: AudioDeviceKind): string | undefined
  /** 换设备；打不开时和别的媒体错误一样提示 */
  switchDevice(kind: AudioDeviceKind, id: string): void
  /**
   * 安卓上切扩音（true）/ 听筒（false）：用 Chromium 自己列出的「Speakerphone」「Headset earpiece」两个麦克风，
   * 它会把声音和麦克风一起切过去。切成了返回 true；没有这两个（不是安卓、iPhone）或切失败返回 false，由外壳来切
   */
  routeSpeaker(on: boolean): Promise<boolean>
  /** 自己挂断：断开房间（服务器那边由 callStore.hangUp 告诉） */
  leave(): void
  /** failed 以后用同一张入场券再连一次（不重新 join，见 CallView） */
  retry(): void
}

/** Chromium 在安卓上给通话列出的两个「麦克风」：选它们就是切扩音 / 听筒（声音和麦克风一起切） */
const SPEAKERPHONE = /speakerphone/i
const EARPIECE = /earpiece/i

/**
 * 有的安卓手机（vivo 等）扩音时，系统的回声消除会把麦克风整个清零，对方什么都听不到。
 * 测到一次就记在这台设备上，以后扩音都不用回声消除（对方可能听到一点自己的回音，总比听不到强）
 */
const SPEAKER_NO_AEC = 'chat.calls.speakerNoAec'

function speakerAecBroken(): boolean {
  try {
    return localStorage.getItem(SPEAKER_NO_AEC) === '1'
  } catch {
    return false
  }
}

function rememberSpeakerAecBroken() {
  try {
    localStorage.setItem(SPEAKER_NO_AEC, '1')
  } catch {
    // 存不了就下次再测
  }
}

/** 打开某个麦克风；echo 为 false 时不用回声消除（降噪和自动音量照开） */
const micOptions = (deviceId: string, echo: boolean) => ({
  deviceId: { exact: deviceId },
  echoCancellation: echo,
  noiseSuppression: true,
  autoGainControl: true,
})

interface AudioRoute {
  speaker: boolean
  deviceId: string
}

const cameraTrack = (lp: LocalParticipant) => lp.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined

/** 给摄像头装上 / 卸下美颜；还没有摄像头时什么也不做（开摄像头时由 LocalTrackPublished 装） */
async function applyBeauty(lp: LocalParticipant, on: boolean, onSlow: () => void) {
  const track = cameraTrack(lp)
  if (!track) return
  const has = track.getProcessor()?.name === 'beauty'
  if (on && !has) await track.setProcessor(createBeautyProcessor({ onSlow }))
  if (!on && has) await track.stopProcessor()
}

const micTrack = (lp: LocalParticipant) => lp.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined

// 扩音时听一下麦克风：被系统清零了就换成不用回声消除的，并记下来（静音时听不出来，等开麦克风再听）
async function checkSpeakerMic(track: LocalAudioTrack, deviceId: string) {
  if (track.isMuted || !(await isDeadSilent(track.mediaStreamTrack))) return
  rememberSpeakerAecBroken()
  await track.restartTrack(micOptions(deviceId, false))
}

/** 按扩音 / 听筒重新打开麦克风；还没有麦克风返回 false */
async function applyRoute(lp: LocalParticipant, r: AudioRoute): Promise<boolean> {
  const track = micTrack(lp)
  if (!track) return false
  // 听筒照常用回声消除；扩音在这台设备上测出过问题就不用
  const echo = !(r.speaker && speakerAecBroken())
  await track.restartTrack(micOptions(r.deviceId, echo))
  if (r.speaker && echo) await checkSpeakerMic(track, r.deviceId)
  return true
}

/** 这些断开说明这台设备不用再待在通话里了：通话结束、被移出、我在别的设备上进了同一个通话 */
const OVER = new Set([DisconnectReason.ROOM_DELETED, DisconnectReason.PARTICIPANT_REMOVED, DisconnectReason.DUPLICATE_IDENTITY])

/** 房间里人和画面变化的事件：收到就重新算一遍参加者 */
const CHANGES = [
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.ParticipantNameChanged,
  RoomEvent.TrackPublished,
  RoomEvent.TrackUnpublished,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.ActiveSpeakersChanged,
  RoomEvent.ConnectionQualityChanged,
] as const

function toParticipant(p: Participant, isLocal: boolean): CallParticipant {
  const camera = p.getTrackPublication(Track.Source.Camera)
  const screen = p.getTrackPublication(Track.Source.ScreenShare)
  // 安卓 App 网络不好时重开过麦克风的，会留下一条没声音的旧的，一直算「开着」（ADR-0030）：以最新的那条为准
  const mic = p.getTrackPublications?.().filter((pub) => pub.source === Track.Source.Microphone).at(-1)
  return {
    micOn: mic ? !mic.isMuted : p.isMicrophoneEnabled,
    userId: p.identity,
    name: p.name || p.identity,
    speaking: p.isSpeaking,
    lost: p.connectionQuality === ConnectionQuality.Lost,
    isLocal,
    videoTrack: camera?.track && !camera.isMuted ? camera.track : undefined,
    screenTrack: screen?.track && !screen.isMuted ? screen.track : undefined,
  }
}

/** 一次连接的情况。key 是这次连接用的入场券和第几次重试：换了 key 就是新的一次，没连上之前当成「正在连接」 */
interface Snapshot {
  key: string
  /** 连上以后才有（没连上时按钮都不能点，参加者也是空的） */
  room: Room | null
  state: RoomState
  error: unknown
  mediaError: unknown
}

const blank = (key: string): Snapshot => ({ key, room: null, state: 'connecting', error: null, mediaError: null })

export function useLiveKitRoom(joinInfo: JoinInfo | null): LiveKitRoom {
  const [attempt, setAttempt] = useState(0)
  const leaving = useRef(false)
  const facing = useRef<'user' | 'environment'>('user')
  /** 安卓上现在是扩音还是听筒、用的哪个麦克风（routeSpeaker 记下，开麦克风时要用） */
  const route = useRef<AudioRoute | null>(null)
  const [beautyOn, setBeautyOn] = useState(() => beautySupported() && loadBeautyPref())
  const [beautySlow, setBeautySlow] = useState(false)
  const beauty = useRef(beautyOn)
  /** 处理不过来时关掉美颜（每次渲染换成最新的，房间事件里也能用） */
  const beautyTooSlow = useRef(() => {})

  const callId = joinInfo?.callId
  const token = joinInfo?.token
  const url = joinInfo ? livekitUrlFor(joinInfo.livekitUrl, location.hostname) : undefined
  const video = joinInfo?.kind === 'video'
  const key = callId && token && url ? `${callId}|${token}|${url}|${attempt}` : ''
  const [snap, setSnap] = useState<Snapshot>(() => blank(key))
  const current = snap.key === key ? snap : blank(key)

  // 只看这几个字符串：重新渲染不会重连；入场券换了（重新 join）或点了重试才重连
  useEffect(() => {
    if (!callId || !token || !url) return
    const r = new Room({ adaptiveStream: true, dynacast: true })
    let closed = false
    leaving.current = false
    facing.current = 'user'
    route.current = null
    // 改这次连接的情况（每次都是新对象，顺便让界面重新算参加者）
    const update = (change: Partial<Snapshot> = {}) => {
      if (closed) return
      setSnap((s) => ({ ...(s.key === key ? s : blank(key)), ...change }))
    }

    // 别人的声音：放进页面里隐藏的 <audio>（画面由界面自己 attach）
    const sounds = new Map<RemoteTrack, HTMLMediaElement>()
    r.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Audio) {
        const element = track.attach()
        element.hidden = true
        document.body.appendChild(element)
        sounds.set(track, element)
      }
      update()
    })
    r.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
      const element = sounds.get(track)
      if (element) {
        track.detach(element)
        element.remove()
        sounds.delete(track)
      }
      update()
    })
    for (const event of CHANGES) r.on(event, () => update())
    // 摄像头第一次打开（发布）时按设置装上美颜；之后关了再开、换前后摄像头，LiveKit 自己会重启处理器
    r.on(RoomEvent.LocalTrackPublished, (pub: LocalTrackPublication) => {
      if (pub.source !== Track.Source.Camera || !beauty.current) return
      applyBeauty(r.localParticipant, true, () => beautyTooSlow.current())
        .then(() => update())
        .catch(() => beautyTooSlow.current())
    })
    r.on(RoomEvent.Reconnecting, () => update({ state: 'reconnecting' }))
    r.on(RoomEvent.Reconnected, () => update({ state: 'connected' }))
    r.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      if (closed || leaving.current) return
      if (reason !== undefined && OVER.has(reason)) {
        useCallStore.getState().ended(callId)
        return
      }
      update({ state: 'failed', room: null })
    })

    void (async () => {
      try {
        await r.connect(url, token)
      } catch (e) {
        update({ error: e, state: 'failed' })
        return
      }
      if (closed) return
      update({ room: r, state: 'connected' })
      // 进通话是点按钮进来的，一般能直接放声音；浏览器不让时等下一次点按钮
      void r.startAudio().catch(() => undefined)
      try {
        // 频道开会和语音通话只开麦克风，视频通话进去就开摄像头
        await r.localParticipant.setMicrophoneEnabled(true)
        // 麦克风开好之前已经切过扩音 / 听筒（视频通话一连上就切扩音）：按切好的重新打开一次
        if (route.current) await applyRoute(r.localParticipant, route.current)
        if (video) await r.localParticipant.setCameraEnabled(true, { facingMode: facing.current })
        update()
      } catch (e) {
        update({ mediaError: e })
      }
    })()

    return () => {
      closed = true
      void r.disconnect()
      sounds.forEach((element) => element.remove())
    }
  }, [key, callId, token, url, video])

  const room = current.room
  const run = (action: (local: LocalParticipant) => Promise<unknown>, ignoreCancel = false) => {
    if (!room) return
    setSnap((s) => ({ ...s, mediaError: null }))
    void room.startAudio().catch(() => undefined)
    action(room.localParticipant)
      .then(() => setSnap((s) => ({ ...s })))
      .catch((e: unknown) => {
        // 共享屏幕时在选择窗口里点了取消：不算出错
        if (ignoreCancel && (e as { name?: string } | null)?.name === 'NotAllowedError') return
        setSnap((s) => ({ ...s, mediaError: e }))
      })
  }

  // 房间事件里要用最新的开关和房间
  useEffect(() => {
    beauty.current = beautyOn
    // 这台设备处理不过来：关掉，以后也不自动开（用户可以再手动打开）
    beautyTooSlow.current = () => {
      setBeautyOn(false)
      setBeautySlow(true)
      saveBeautyPref(false)
      if (room) void applyBeauty(room.localParticipant, false, () => undefined).then(() => setSnap((s) => ({ ...s })), () => undefined)
    }
  })

  const local = room?.localParticipant
  const participants = room
    ? [toParticipant(room.localParticipant, true), ...[...room.remoteParticipants.values()].map((p) => toParticipant(p, false))]
    : []

  return {
    state: current.state,
    participants,
    micOn: local?.isMicrophoneEnabled ?? false,
    camOn: local?.isCameraEnabled ?? false,
    sharing: local?.isScreenShareEnabled ?? false,
    error: current.error,
    mediaError: current.mediaError,
    toggleMic: () =>
      run(async (lp) => {
        await lp.setMicrophoneEnabled(!lp.isMicrophoneEnabled)
        const r = route.current
        const track = micTrack(lp)
        if (lp.isMicrophoneEnabled && r?.speaker && track && !speakerAecBroken()) await checkSpeakerMic(track, r.deviceId)
      }),
    toggleCam: () => run((lp) => lp.setCameraEnabled(!lp.isCameraEnabled, { facingMode: facing.current })),
    switchCamera: () =>
      run(async (lp) => {
        const track = lp.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined
        if (!track) return
        facing.current = facing.current === 'user' ? 'environment' : 'user'
        await track.restartTrack({ facingMode: facing.current })
      }),
    devices: async (kind) =>
      (await Room.getLocalDevices(kind, false)).map((d) => ({ id: d.deviceId, label: d.label })),
    activeDevice: (kind) => room?.getActiveDevice(kind),
    switchDevice: (kind, id) => {
      if (!room) return
      setSnap((s) => ({ ...s, mediaError: null }))
      room
        .switchActiveDevice(kind, id)
        .then(() => setSnap((s) => ({ ...s })))
        .catch((e: unknown) => setSnap((s) => ({ ...s, mediaError: e })))
    },
    routeSpeaker: async (on) => {
      if (!room) return false
      try {
        const inputs = await Room.getLocalDevices('audioinput', false)
        const target = inputs.find((d) => (on ? SPEAKERPHONE : EARPIECE).test(d.label))
        if (!target) return false
        route.current = { speaker: on, deviceId: target.deviceId }
        // 还没有麦克风时先记下设备，麦克风开好后按 route 再打开一次
        if (!(await applyRoute(room.localParticipant, route.current))) await room.switchActiveDevice('audioinput', target.deviceId)
        return true
      } catch {
        return false
      }
    },
    beautySupported: beautySupported(),
    beautyOn,
    beautySlow,
    toggleBeauty: () => {
      const on = !beautyOn
      setBeautyOn(on)
      setBeautySlow(false)
      saveBeautyPref(on)
      // 美颜装不上不算媒体错误（摄像头照常），当作处理不过来
      if (room) {
        applyBeauty(room.localParticipant, on, () => beautyTooSlow.current())
          .then(() => setSnap((s) => ({ ...s })))
          .catch(() => beautyTooSlow.current())
      }
    },
    toggleShare: () => run((lp) => lp.setScreenShareEnabled(!lp.isScreenShareEnabled, { audio: false }), true),
    leave: () => {
      leaving.current = true
      void room?.disconnect()
    },
    retry: () => setAttempt((n) => n + 1),
  }
}
