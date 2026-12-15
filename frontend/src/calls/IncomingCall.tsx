import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { desktop } from '../desktop/bridge'
import { usePeople } from '../api/users'
import { isNativeApp, native } from '../native/bridge'
import { useNativeInfo } from '../native/nativeInfo'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { departmentLabel } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { PhoneIcon, PhoneOffIcon, VideoIcon } from '../ui/icons'
import { DEFAULT_CALL_SOUND, useNotificationSettings } from '../notifications/sounds'
import { useCallStore } from './callStore'
import { setRingCard, startRingtone, stopRingtone } from './ringtone'
import { useIsHidden } from './useIsHidden'
import '../styles/calls.css'

/** 这个 <dialog> 是不是用模态方式开着的；浏览器不认 :modal 时当它是 */
function isModal(dialog: Element) {
  try {
    return dialog.matches(':modal')
  } catch {
    return true
  }
}

/**
 * 摆放来电窗口。平时是不挡操作的小窗（非模态 <dialog>）；页面上开着别的模态框（群资料、设置……）时，
 * 模态框外面的东西都点不了，这时来电窗口也用模态方式打开，叠在它上面。那个模态框关了再变回小窗
 */
function placeIncoming(dialog: HTMLDialogElement, modal: { current: boolean }) {
  const otherModal = Array.from(document.querySelectorAll('dialog[open]')).some((d) => d !== dialog && isModal(d))
  if (otherModal === modal.current && dialog.open) return
  if (dialog.open) dialog.close?.()
  modal.current = otherModal
  if (otherModal && dialog.showModal) dialog.showModal()
  else if (dialog.show) dialog.show()
  else dialog.setAttribute('open', '')
}

/**
 * 来电提醒：有人打进来时弹出，放铃声，可以接听或拒绝。
 * 在安卓 App 里页面在后台时什么都不做：那时由外壳弹系统来电界面，网页再响就重复了。
 * iPhone App 里一直不弹、不响（外壳的 callKit）：系统来电界面（CallKit）总会弹，接听、拒绝都在那里；
 * 这边知道不用再响了（对方挂了、在别的设备上接了）时告诉外壳收掉它
 */
export function IncomingCall() {
  const { t, i18n } = useTranslation()
  const incoming = useCallStore((s) => s.incoming)
  const busy = useCallStore((s) => s.current !== null)
  const accepting = useCallStore((s) => s.accepting !== null)
  const hidden = useIsHidden()
  const info = useNativeInfo()
  const callKit = info?.callKit === true
  // App 里还没问到外壳是哪种（刚打开那一下）时先不响，免得 iPhone 上和系统来电界面一起响
  const silent = isNativeApp && (hidden || callKit || info === undefined)
  const caller = usePeople(incoming ? [incoming.callerId] : []).data?.find((p) => p.id === incoming?.callerId)
  // 手机上整屏（2026-12 改版草图）：大头像外面几圈光，名字，「邀请你视频通话」，下面圆形的拒绝、接听
  const full = useMobileShell()

  const ringing = incoming !== null && !silent
  // 铃声：设置里选的；免打扰（或专注时间）里、或者选了「关」时不响，窗口照样弹
  const chosen = useNotificationSettings().data?.callSound ?? DEFAULT_CALL_SOUND
  const sound = incoming?.quiet ? 'off' : chosen
  // 浏览器拦住了铃声（页面一次都没被点过）：窗口里说一句，点一下页面以后就响
  const [blockedCall, setBlockedCall] = useState<string | null>(null)
  const callId = incoming?.callId ?? null
  // iPhone App：这个来电在网页这边没了（挂了、接了、拒了），收掉系统来电界面（外壳那边已经接了的不受影响）
  useEffect(() => {
    if (!callKit || !callId) return
    return () => void native?.dismissIncomingCall?.({ callId }).catch(() => undefined)
  }, [callKit, callId])
  useEffect(() => {
    if (!ringing) return
    startRingtone(sound, { onBlocked: () => setBlockedCall(callId), onPlaying: () => setBlockedCall(null) })
    return stopRingtone
  }, [ringing, sound, callId])
  // 锁屏上的播放卡片写成来电的样子（名字加载出来、换了来电时更新；停响时 stopRingtone 收掉）
  const cardName = caller?.displayName
  const cardAvatar = caller?.avatarUrl ?? null
  const cardDept = departmentLabel(caller?.department, i18n.language)
  const cardKind = incoming?.kind
  useEffect(() => {
    if (!ringing || sound === 'off') return
    const kindText = cardKind === 'video' ? t('calls.videoCall') : t('calls.voiceCall')
    setRingCard({
      title: cardName ? t('calls.incoming', { name: cardName }) : t('calls.incomingUnknown'),
      subtitle: cardDept ? `${cardDept} · ${kindText}` : kindText,
      avatarUrl: cardAvatar,
    })
  }, [ringing, sound, callId, cardName, cardAvatar, cardDept, cardKind, t])
  const blockedNote =blockedCall !== null && blockedCall === callId && sound !== 'off' && (
    <span className="incoming-call-note" role="status">
      {t('calls.soundBlocked')}
    </span>
  )

  // 打开来电窗口；响铃期间有模态框打开或关上时重新摆放
  const ref = useRef<HTMLDialogElement>(null)
  const modal = useRef(false)
  useEffect(() => {
    const dialog = ref.current
    if (!ringing || !dialog) return
    modal.current = false
    const place = () => placeIncoming(dialog, modal)
    place()
    const observer = new MutationObserver(place)
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
    return () => observer.disconnect()
  }, [ringing])

  const name = caller?.displayName ?? '…'
  const kind = incoming?.kind
  // 桌面版窗口不在前台：让外壳弹系统通知、任务栏闪（旧外壳没有这个方法）。一次来电只发一次：
  // 等 0.8 秒让来电人的名字加载出来，还没有就用不带名字的标题，免得通知上写「… 来电」。铃声照常响
  const latest = useRef({ caller: caller?.displayName, kind })
  useEffect(() => {
    latest.current = { caller: caller?.displayName, kind }
  })
  useEffect(() => {
    if (!ringing || !desktop?.ringing || document.hasFocus()) return
    let sent = false
    const timer = setTimeout(() => {
      const { caller: who, kind: k } = latest.current
      sent = true
      desktop?.ringing?.({
        title: who ? t('calls.incoming', { name: who }) : t('calls.incomingUnknown'),
        body: k === 'video' ? t('calls.videoCall') : t('calls.voiceCall'),
      })
    }, 800)
    return () => {
      clearTimeout(timer)
      if (sent) desktop?.stopRinging?.()
    }
  }, [ringing, t])

  if (!incoming || silent) return null
  if (full) {
    const invite = busy ? t('calls.busy') : t(incoming.kind === 'video' ? 'calls.invitesVideo' : 'calls.invitesVoice')
    return (
      <dialog ref={ref} className="incoming-call is-full" role="alertdialog" aria-label={t('calls.incoming', { name })}
        onCancel={(e) => e.preventDefault()}>
        <div className="incoming-call-hero">
          <span className="incoming-call-rings" aria-hidden="true">
            <Avatar name={name} seed={incoming.callerId} size={124} src={caller?.avatarUrl} />
          </span>
          <span className="incoming-call-name name-clip">{name}</span>
          <span className="incoming-call-kind">{departmentLabel(caller?.department, i18n.language) ? `${departmentLabel(caller?.department, i18n.language)} · ${invite}` : invite}</span>
          {blockedNote}
        </div>
        <div className="incoming-call-actions">
          <button
            type="button"
            className="incoming-call-round is-decline"
            disabled={accepting}
            onClick={() => void useCallStore.getState().decline()}
          >
            <span className="incoming-call-disc" aria-hidden="true">
              <PhoneOffIcon />
            </span>
            {t('calls.decline')}
          </button>
          <button
            type="button"
            className="incoming-call-round is-accept"
            disabled={accepting}
            onClick={() => void useCallStore.getState().accept()}
          >
            <span className="incoming-call-disc" aria-hidden="true">
              {incoming.kind === 'video' ? <VideoIcon /> : <PhoneIcon />}
            </span>
            {t('calls.accept')}
          </button>
        </div>
      </dialog>
    )
  }
  return (
    // Esc 不关：关了窗口铃声还在响，要拒绝就点「拒绝」
    <dialog ref={ref} className="incoming-call" role="alertdialog" aria-label={t('calls.incoming', { name })}
      onCancel={(e) => e.preventDefault()}>
      <Avatar name={name} seed={incoming.callerId} size={44} src={caller?.avatarUrl} />
      <div className="incoming-call-text">
        <span className="incoming-call-name name-clip">{t('calls.incoming', { name })}</span>
        <span className="incoming-call-kind">
          {busy ? t('calls.busy') : incoming.kind === 'video' ? t('calls.videoCall') : t('calls.voiceCall')}
        </span>
        {blockedNote}
      </div>
      <div className="incoming-call-actions">
        <button
          type="button"
          className="btn btn-danger"
          disabled={accepting}
          onClick={() => void useCallStore.getState().decline()}
        >
          {t('calls.decline')}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={accepting}
          onClick={() => void useCallStore.getState().accept()}
        >
          {t('calls.accept')}
        </button>
      </div>
    </dialog>
  )
}
