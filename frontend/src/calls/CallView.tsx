import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { JoinInfo } from '../api/types'
import { usePeople } from '../api/users'
import { departmentLabel } from '../profile/details'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { errorMessage } from '../lib/errors'
import { useBackClose } from '../native/backStack'
import { isNativeApp, native } from '../native/bridge'
import { PersonAvatar } from '../chat/PersonAvatar'
import {
  BeautyIcon,
  LayoutGridIcon,
  MaximizeIcon,
  MicIcon,
  MicOffIcon,
  MinimizeIcon,
  PhoneIcon,
  PhoneOffIcon,
  ScreenShareIcon,
  SpeakerIcon,
  SwitchCameraIcon,
  VideoIcon,
  VideoOffIcon,
} from '../ui/icons'
import { leaveCallOnUnload } from '../api/calls'
import { tokenExpired, useCallStore } from './callStore'
import { clock, useCallTitle } from './callTitle'
import { NativeCall } from './NativeCall'
import { wholeFrame } from './videoFit'
import { hasNativeCall } from './nativeCallSupport'
import { useNativeInfo } from '../native/nativeInfo'
import { currentPlatform, isSecureAddress, mediaErrorMessage } from './mediaErrors'
import {
  useLiveKitRoom,
  type AudioDevice,
  type AudioDeviceKind,
  type CallParticipant,
  type LiveKitRoom,
  type MediaTrackHandle,
} from './useLiveKitRoom'
import '../styles/calls.css'

/** 调外壳：旧外壳没有这个方法、调失败都不管（Capacitor 返回 Promise，测试里的假外壳可能不返回） */
function quietly(result: Promise<void> | void | undefined) {
  void Promise.resolve(result).catch(() => undefined)
}

/** 同时最多显示几个视频画面，其余的人只显示头像（spec：最多 20 人、9 个画面） */
export const MAX_VIDEO_TILES = 9

/**
 * 通话界面：全屏，或者缩小（电脑上是右下角的小窗，手机外框里是顶部一条「通话中 · 03:12」），缩小时通话不断。
 * 挂在 AppShell 最外层，换会话、手机和电脑外框来回切都不会重新连
 */
export function CallView() {
  const current = useCallStore((s) => s.current)
  const shell = useNativeInfo()
  if (!current) return null
  // 安卓 App：先问清外壳有没有原生通话画面，问到之前网页不连（免得两边各连一次）
  if (isNativeApp && shell === undefined) return null
  if (shell?.nativeCall && hasNativeCall()) return <NativeCall key={current.joinInfo.callId} joinInfo={current.joinInfo} />
  return <ActiveCall key={current.joinInfo.callId} joinInfo={current.joinInfo} minimized={current.minimized} />
}

/**
 * 排画面：有人共享屏幕时屏幕占主位置；一对一是对方大、自己小；三人以上是别人的网格，自己是右下角的小画面（2026-12 改版草图）
 */
function arrange(people: CallParticipant[]) {
  const sharer = people.find((p) => p.screenTrack)
  if (sharer) return { screen: sharer, main: undefined, pip: undefined, grid: people }
  if (people.length === 2) {
    const other = people.find((p) => !p.isLocal) ?? people[1]
    return { screen: undefined, main: other, pip: people.find((p) => p !== other), grid: [] }
  }
  const me = people.find((p) => p.isLocal)
  if (people.length >= 3 && me) return { screen: undefined, main: undefined, pip: me, grid: people.filter((p) => p !== me) }
  return { screen: undefined, main: undefined, pip: undefined, grid: people }
}

/**
 * 点了谁就放大谁（focus 是被点的人的 id，null 是默认排法；和安卓 CallLayout.focus 一样）：一对一时点小画面，大小对调；
 * 三人以上点网格里的谁，谁铺满（自己还是右下角的小画面）。有人共享屏幕时不变；点的人走了也回到默认
 */
function focusLayout<P extends { userId: string }>(
  a: { screen?: P; main?: P; pip?: P; grid: P[] },
  focus: string | null,
): { screen?: P; main?: P; pip?: P; grid: P[] } {
  if (!focus || a.screen) return a
  if (a.main && a.pip?.userId === focus) return { screen: undefined, main: a.pip, pip: a.main, grid: [] }
  const picked = a.grid.find((p) => p.userId === focus)
  if (!a.main && a.grid.length > 1 && picked) return { screen: undefined, main: picked, pip: a.pip, grid: [] }
  return a
}

/** 点了画面以后放大谁：点大画面回到默认；点了没变化的也回到默认 */
function tappedFocus<P extends { userId: string }>(
  natural: { screen?: P; main?: P; pip?: P; grid: P[] },
  shown: { main?: P },
  id: string,
): string | null {
  if (id === shown.main?.userId) return null
  return focusLayout(natural, id) === natural ? null : id
}

/** 哪些人的视频能显示：按顺序最多 9 个 */
function videoAllowed(people: CallParticipant[]): Set<string> {
  return new Set(people.filter((p) => p.videoTrack).slice(0, MAX_VIDEO_TILES).map((p) => p.userId))
}

/** 第一次连上以后过了多久（秒） */
function useElapsed(connected: boolean): number {
  const since = useRef<number | null>(null)
  const [seconds, setSeconds] = useState(0)
  // 重新连接时停一下，连回来接着按第一次连上的时间算
  useEffect(() => {
    if (!connected) return
    const start = (since.current ??= Date.now())
    const timer = setInterval(() => setSeconds(Math.max(0, Math.floor((Date.now() - start) / 1000))), 1000)
    return () => clearInterval(timer)
  }, [connected])
  return seconds
}

/** 对方不见了多久才写「正在重连」：闪断一下、对方正常挂断（紧接着通话就结束）时不闪这行字 */
export const PEER_AWAY_MS = 1500

/**
 * 私聊里对方断线了，服务器正在等他回来（30 秒，ADR-0022）。seen：对方来过，
 * 不在时就不是「等别人加入」；away：不见了一会儿，写「对方网络断了，正在重连…」
 */
function usePeerAway(direct: boolean, room: LiveKitRoom): { seen: boolean; away: boolean } {
  const others = room.participants.filter((p) => !p.isLocal)
  const [seen, setSeen] = useState(false)
  if (direct && !seen && others.length > 0) setSeen(true)
  const gone = seen && room.state === 'connected' && others.every((p) => p.lost)
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (!gone) return
    const timer = setTimeout(() => setAway(true), PEER_AWAY_MS)
    return () => {
      clearTimeout(timer)
      setAway(false)
    }
  }, [gone])
  return { seen, away }
}

function ActiveCall({ joinInfo, minimized }: { joinInfo: JoinInfo; minimized: boolean }) {
  const { t } = useTranslation()
  const room = useLiveKitRoom(joinInfo)
  const mobile = useMobileShell()
  const elapsed = useElapsed(room.state === 'connected')
  const people = usePeople(room.participants.map((p) => p.userId)).data
  const photos = new Map((people ?? []).map((p) => [p.id, p.avatarUrl]))
  const { i18n } = useTranslation()
  const depts = new Map((people ?? []).map((p) => [p.id, departmentLabel(p.department, i18n.language)]))
  const title = useCallTitle(joinInfo.conversationId)
  const setMinimized = useCallStore((s) => s.setMinimized)
  const [retryError, setRetryError] = useState<unknown>(null)
  // 安卓返回键：整屏的通话先缩小成小条（不挂断）
  useBackClose(!minimized, () => setMinimized(true))

  // 安卓 App：进通话时外壳开前台服务（通知栏「通话中」），离开时关掉。旧外壳没有这两个方法
  useEffect(() => {
    quietly(native?.callStarted?.({ video: joinInfo.kind === 'video' }))
    return () => quietly(native?.callEnded?.())
  }, [joinInfo.callId, joinInfo.kind])

  // 关掉、刷新网页：告诉服务器我走了，不当成断线
  useEffect(() => {
    const leave = () => leaveCallOnUnload(joinInfo.callId)
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [joinInfo.callId])

  // 安卓 App 的听筒 / 扩音：视频通话一开始扩音，语音通话走听筒（和打电话一样）。
  // 先让网页里的 Chromium 切（它把声音和麦克风一起切）；它切不了才让外壳切。
  // 只让外壳切时，有的手机（vivo）扩音后麦克风没声音
  const [speakerOn, setSpeakerOn] = useState(joinInfo.kind === 'video')
  const speakerNow = useRef(speakerOn)
  const latestRoom = useRef(room)
  useEffect(() => {
    latestRoom.current = room
  })
  const route = (on: boolean) => {
    void latestRoom.current.routeSpeaker(on).then((done) => {
      if (!done) quietly(native?.setSpeaker?.({ on }))
    })
  }
  // 连上（或重连上）以后按现在的选择切一次：麦克风打开以后才切得了
  const connected = room.state === 'connected'
  useEffect(() => {
    if (connected && native?.setSpeaker) route(speakerNow.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, joinInfo.callId])
  const speaker = native?.setSpeaker
    ? {
        on: speakerOn,
        toggle: () => {
          const next = !speakerOn
          speakerNow.current = next
          setSpeakerOn(next)
          route(next)
        },
      }
    : undefined

  const hangUp = () => {
    room.leave()
    void useCallStore.getState().hangUp()
  }

  // 重试：同一台设备每个通话只能 join 一次（再 join 服务器会当成换了设备），所以先用原来的入场券重连；
  // 入场券（10 分钟）过期了才重新 join 拿新的，那时原来的连接早断了，服务器当成换设备也没关系
  const retry = () => {
    setRetryError(null)
    if (tokenExpired(joinInfo.token)) void useCallStore.getState().rejoin().catch(setRetryError)
    else room.retry()
  }

  const peer = usePeerAway(!!joinInfo.direct, room)
  const status = `${t('calls.inCall')} · ${clock(elapsed)}`
  // 缩小时没有地方另外写，换掉「通话中」那行
  const smallStatus = peer.away ? t('calls.peerReconnecting') : status
  const layout = arrange(room.participants)
  // 整屏时点画面放大（缩小的小窗、顶部条里不用）
  const [focus, setFocus] = useState<string | null>(null)
  const shown = focusLayout(layout, focus)
  const videos = videoAllowed(room.participants)
  const tile = (p: CallParticipant, clickable = false, big = false) => (
    <PersonTile
      key={p.userId}
      person={p}
      showVideo={videos.has(p.userId)}
      photo={photos.get(p.userId)}
      dept={depts.get(p.userId) || undefined}
      big={big}
      enlarged={clickable && shown.main?.userId === p.userId && shown !== layout}
      onSelect={clickable && !layout.screen ? () => setFocus(tappedFocus(layout, shown, p.userId)) : undefined}
    />
  )

  if (minimized) {
    if (mobile) {
      return (
        <section className="call-view is-strip" data-state={room.state} aria-label={t('calls.inCall')}>
          <button type="button" className="call-strip" title={t('calls.backToCall')} onClick={() => setMinimized(false)}>
            <span className="call-strip-dot" aria-hidden="true" />
            {smallStatus}
          </button>
        </section>
      )
    }
    const mini = layout.screen ?? layout.main ?? room.participants.find((p) => !p.isLocal) ?? room.participants[0]
    return (
      <section className="call-view is-mini" data-state={room.state} aria-label={t('calls.inCall')}>
        <div className="call-mini-stage">
          {mini && (layout.screen ? <ScreenTile person={layout.screen} /> : tile(mini, false, true))}
        </div>
        <div className="call-mini-bar">
          <span className="call-mini-status">{smallStatus}</span>
          <button
            type="button"
            className="icon-button icon-button-small"
            title={t('calls.backToCall')}
            aria-label={t('calls.backToCall')}
            onClick={() => setMinimized(false)}
          >
            <MaximizeIcon width={16} height={16} />
          </button>
          <button type="button" className="call-control is-danger is-small" aria-label={t('calls.hangUp')} title={t('calls.hangUp')} onClick={hangUp}>
            <PhoneOffIcon width={16} height={16} />
          </button>
        </div>
      </section>
    )
  }

  const alone = room.state === 'connected' && room.participants.length <= 1 && !peer.seen
  const phone = mobile || isNativeApp
  const minimize = () => setMinimized(true)
  return (
    <section className="call-view is-full" data-state={room.state} aria-label={t('calls.inCall')}>
      <header className="call-top">
        {/* 左边：会话名，下面「12:48 · 5 人在会里」；右边网格小标签 */}
        <div className="call-top-title">
          {title && <span className="call-top-name name-clip">{title}</span>}
          <span className="call-top-status">
            {status}
            {room.participants.length > 1 && ` · ${t('calls.peopleIn', { count: room.participants.length })}`}
          </span>
        </div>
        {!phone && room.participants.length >= 3 && !layout.screen && (
          <span className="call-top-chip">
            <LayoutGridIcon width={14} height={14} aria-hidden="true" />
            {t('calls.gridView')}
          </span>
        )}
        {/* 手机上缩小在右上角；电脑上放到下面一排，不挨着窗口右上角的最小化 / 关闭 */}
        {phone && (
          <button type="button" className="icon-button" title={t('calls.minimize')} aria-label={t('calls.minimize')} onClick={minimize}>
            <MinimizeIcon />
          </button>
        )}
      </header>

      <div className={`call-stage${shown.grid.length > 0 && !shown.screen ? ` call-grid call-grid-${gridSize(shown.grid.length)}${shown.pip ? ' has-self' : ''}` : ''}`}>
        {shown.screen && (
          <>
            <div className="call-main">
              <ScreenTile person={shown.screen} />
            </div>
            <div className="call-strip-row">{shown.grid.map((p) => tile(p))}</div>
          </>
        )}
        {shown.main && <div className="call-main">{tile(shown.main, true, true)}</div>}
        {shown.pip && <div className="call-pip">{tile(shown.pip, true)}</div>}
        {!shown.screen && shown.grid.map((p) => tile(p, true))}
      </div>

      <RoomStatus room={room} alone={alone} peerAway={peer.away} retryError={retryError} onRetry={retry} />
      {room.mediaError ? (
        <p className="call-media-error" role="alert">
          {mediaErrorMessage(room.mediaError, currentPlatform(), isSecureAddress())}
        </p>
      ) : null}
      {room.beautySlow && !room.mediaError ? (
        <p className="call-media-error" role="status">
          {t('calls.beautySlow')}
        </p>
      ) : null}

      <Controls room={room} phone={phone} speaker={speaker} onMinimize={minimize} onHangUp={hangUp} />
    </section>
  )
}

/** 网格几列：按人数取一个接近正方形的排法 */
function gridSize(count: number): number {
  if (count <= 1) return 1
  if (count <= 4) return 2
  if (count <= 9) return 3
  return 4
}

function RoomStatus({ room, alone, peerAway, retryError, onRetry }: {
  room: LiveKitRoom
  alone: boolean
  peerAway: boolean
  retryError: unknown
  onRetry: () => void
}) {
  const { t } = useTranslation()
  if (room.state === 'failed') {
    return (
      <div className="call-status is-failed" role="alert">
        <span>{t('calls.failed')}</span>
        {retryError ? <span className="call-status-detail">{errorMessage(retryError, t)}</span> : null}
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          {t('calls.retry')}
        </button>
      </div>
    )
  }
  if (room.state === 'reconnecting') {
    return (
      <div className="call-status" role="status">
        {t('calls.reconnecting')}
      </div>
    )
  }
  if (room.state === 'connecting') {
    return (
      <div className="call-status" role="status">
        {t('calls.connecting')}
      </div>
    )
  }
  if (peerAway) {
    return (
      <div className="call-status" role="status">
        {t('calls.peerReconnecting')}
      </div>
    )
  }
  return alone ? <div className="call-status is-quiet">{t('calls.waiting')}</div> : null
}

function Controls({ room, phone, speaker, onMinimize, onHangUp }: {
  room: LiveKitRoom
  phone: boolean
  speaker?: { on: boolean; toggle: () => void }
  onMinimize: () => void
  onHangUp: () => void
}) {
  const { t } = useTranslation()
  const ready = room.state === 'connected'
  const control = (label: string, icon: ReactNode, onClick: () => void, on = false, disabled = false) => (
    <Labelled label={label}>
      <button
        type="button"
        className={`call-control${on ? ' is-on' : ''}`}
        aria-label={label}
        title={label}
        disabled={!ready || disabled}
        onClick={onClick}
      >
        {icon}
      </button>
    </Labelled>
  )
  return (
    <div className="call-controls" role="toolbar" aria-label={t('calls.inCall')}>
      {control(room.micOn ? t('calls.mute') : t('calls.unmute'), room.micOn ? <MicIcon /> : <MicOffIcon />, room.toggleMic, !room.micOn)}
      {control(room.camOn ? t('calls.cameraOff') : t('calls.cameraOn'), room.camOn ? <VideoIcon /> : <VideoOffIcon />, room.toggleCam, !room.camOn)}
      {/* 手机上换前后摄像头；共享屏幕只有电脑上有（手机要额外的系统权限，以后再说） */}
      {phone
        ? control(t('calls.switchCamera'), <SwitchCameraIcon />, room.switchCamera)
        : control(room.sharing ? t('calls.stopShare') : t('calls.shareScreen'), <ScreenShareIcon />, room.toggleShare, room.sharing)}
      {/* 美颜：开着时亮起来；摄像头关着时点不了（设置记在这台设备上，开摄像头就用上） */}
      {room.beautySupported &&
        control(room.beautyOn ? t('calls.beautyOff') : t('calls.beautyOn'), <BeautyIcon />, room.toggleBeauty, room.beautyOn, !room.camOn)}
      {/* 电脑上选麦克风、声音从哪里出来（手机上由系统和下面的扬声器按钮管） */}
      {!phone && <DevicePicker room={room} disabled={!ready} />}
      {/* 只有安卓 App 能切听筒和扩音（浏览器里由系统决定）：按钮写着现在是哪种，扩音时亮起来，点一下换另一种 */}
      {speaker && (
        <Labelled label={speaker.on ? t('calls.speaker') : t('calls.earpiece')}>
          <button
            type="button"
            className={`call-control${speaker.on ? ' is-on' : ''}`}
            aria-label={speaker.on ? t('calls.speaker') : t('calls.earpiece')}
            title={speaker.on ? t('calls.toEarpiece') : t('calls.toSpeaker')}
            onClick={speaker.toggle}
          >
            {speaker.on ? <SpeakerIcon /> : <PhoneIcon />}
          </button>
        </Labelled>
      )}
      {/* 没连上时也能缩小 */}
      {!phone && (
        <Labelled label={t('calls.minimize')}>
          <button type="button" className="call-control" aria-label={t('calls.minimize')} title={t('calls.minimize')} onClick={onMinimize}>
            <MinimizeIcon />
          </button>
        </Labelled>
      )}
      <Labelled label={t('calls.hangUp')}>
        <button type="button" className="call-control is-danger" aria-label={t('calls.hangUp')} title={t('calls.hangUp')} onClick={onHangUp}>
          <PhoneOffIcon />
        </button>
      </Labelled>
    </div>
  )
}

/** 按钮下面写上名字（像手机打电话的界面）。读屏软件已经从按钮的 aria-label 读到了，这里不再读一遍 */
function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="call-control-item">
      {children}
      <span className="call-control-label" aria-hidden="true">
        {label}
      </span>
    </div>
  )
}

/** 电脑上的「声音设备」：点开选麦克风和声音输出。浏览器不支持换输出（Safari、Firefox）时只有麦克风 */
function DevicePicker({ room, disabled }: { room: LiveKitRoom; disabled: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [lists, setLists] = useState<{ input: AudioDevice[]; output: AudioDevice[] } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useBackClose(open, () => setOpen(false))
  const latest = useRef(room)
  useEffect(() => {
    latest.current = room
  })

  // 每次点开都重新读一遍：插拔耳机后列表会变
  useEffect(() => {
    if (!open) return
    let gone = false
    const read = (kind: AudioDeviceKind) => latest.current.devices(kind).catch(() => [])
    void Promise.all([read('audioinput'), read('audiooutput')]).then(([input, output]) => {
      if (!gone) setLists({ input, output })
    })
    // 点外面收起来
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => {
      gone = true
      document.removeEventListener('pointerdown', outside)
    }
  }, [open])

  const choice = (kind: AudioDeviceKind, label: string, devices: AudioDevice[], unnamed: (n: number) => string) => (
    <label className="call-devices-field">
      <span>{label}</span>
      <select value={room.activeDevice(kind) ?? ''} onChange={(e) => room.switchDevice(kind, e.target.value)}>
        {devices.map((d, i) => (
          <option key={d.id} value={d.id}>
            {d.label || unnamed(i + 1)}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <div
      className="call-control-item call-devices"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <button
        type="button"
        className={`call-control${open ? ' is-on' : ''}`}
        aria-label={t('calls.devices')}
        title={t('calls.devices')}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <SpeakerIcon />
      </button>
      <span className="call-control-label" aria-hidden="true">
        {t('calls.devices')}
      </span>
      {open && lists && (
        <div className="call-devices-menu" role="group" aria-label={t('calls.devices')}>
          {choice('audioinput', t('calls.microphone'), lists.input, (n) => t('calls.microphoneN', { n }))}
          {lists.output.length > 0 && choice('audiooutput', t('calls.soundOutput'), lists.output, (n) => t('calls.outputN', { n }))}
        </div>
      )}
    </div>
  )
}

function PersonTile({ person: p, showVideo, photo, dept, big = false, enlarged = false, onSelect }: {
  person: CallParticipant
  showVideo: boolean
  photo?: string | null
  /** 名字后面的部门（草图：「陈予 产品」） */
  dept?: string
  /** 大画面（一对一的对方、放大的人、缩小后的小窗）：画面方向和框不一样时完整显示，不裁 */
  big?: boolean
  /** 是点了以后放大的那个：再点一下回到原来的排法 */
  enlarged?: boolean
  /** 点画面放大（或者换回来） */
  onSelect?: () => void
}) {
  const { t } = useTranslation()
  // 画面到了没有：第一帧到之前（网络慢、摄像头刚开）先显示头像，不是一块黑的
  const [playing, setPlaying] = useState(false)
  const video = showVideo ? p.videoTrack : undefined
  const name = p.isLocal ? t('calls.you') : p.name
  const classes = ['call-tile', p.speaking && 'is-speaking', onSelect && 'is-clickable'].filter(Boolean).join(' ')
  const selectLabel = enlarged ? t('calls.restoreLayout') : t('calls.enlarge', { name })
  const clickable = onSelect
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-label': selectLabel,
        title: selectLabel,
        onClick: onSelect,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          onSelect()
        },
      }
    : {}
  return (
    <div className={classes} data-user={p.userId} {...clickable}>
      {video && (
        <TrackVideo track={video} mirror={p.isLocal} fit={big ? 'auto' : 'cover'} waiting={!playing} onPlaying={setPlaying} />
      )}
      {!(video && playing) && (
        <span className="call-tile-avatar">
          <PersonAvatar name={p.name} userId={p.userId} size={72} src={photo} />
        </span>
      )}
      <span className="call-tile-name" title={name}>
        {p.micOn !== undefined && (
          <span className={`call-tile-mic${p.micOn ? '' : ' is-off'}`} aria-label={p.micOn ? undefined : t('calls.muted')}>
            {p.micOn ? <MicIcon width={13} height={13} aria-hidden="true" /> : <MicOffIcon width={13} height={13} aria-hidden="true" />}
          </span>
        )}
        <span className="name-clip">{name}</span>
        {dept && !p.isLocal && <span className="call-tile-dept">{dept}</span>}
      </span>
    </div>
  )
}

function ScreenTile({ person: p }: { person: CallParticipant }) {
  const { t } = useTranslation()
  const label = t('calls.screenOf', { name: p.isLocal ? t('calls.you') : p.name })
  return (
    <div className="call-tile call-screen" data-screen={p.userId}>
      {p.screenTrack && <TrackVideo track={p.screenTrack} fit="contain" />}
      <span className="call-tile-name name-clip" title={label}>
        {label}
      </span>
    </div>
  )
}

/**
 * 把画面接到 <video> 上；画面换了或者卸载时取下来。fit：cover 铺满（裁掉多的），contain 完整显示，
 * auto 按画面和框的方向自己选（见 wholeFrame；对方转手机、拉窗口时跟着变）
 */
function TrackVideo({ track, mirror = false, fit = 'cover', waiting = false, onPlaying }: {
  track: MediaTrackHandle
  mirror?: boolean
  fit?: 'cover' | 'contain' | 'auto'
  /** 第一帧还没到：先不画，后面的头像露出来 */
  waiting?: boolean
  onPlaying?: (playing: boolean) => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const [whole, setWhole] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    track.attach(element)
    return () => {
      track.detach(element)
      onPlaying?.(false)
    }
  }, [track, onPlaying])
  useEffect(() => {
    const element = ref.current
    if (!element || fit !== 'auto') return
    const check = () => setWhole(wholeFrame(element.videoWidth, element.videoHeight, element.clientWidth, element.clientHeight))
    check()
    element.addEventListener('resize', check)
    element.addEventListener('loadedmetadata', check)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(check)
    observer?.observe(element)
    return () => {
      element.removeEventListener('resize', check)
      element.removeEventListener('loadedmetadata', check)
      observer?.disconnect()
    }
  }, [fit, track])
  const contain = fit === 'contain' || (fit === 'auto' && whole)
  const classes = ['call-video', mirror && 'is-mirrored', contain && 'is-contain', waiting && 'is-waiting'].filter(Boolean).join(' ')
  // 声音另外放（useLiveKitRoom 里的 <audio>），这里静音
  return <video ref={ref} className={classes} autoPlay playsInline muted onLoadedData={() => onPlaying?.(true)} />
}
