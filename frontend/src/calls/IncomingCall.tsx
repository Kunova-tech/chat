import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { desktop } from '../desktop/bridge'
import { usePeople } from '../api/users'
import { isNativeApp } from '../native/bridge'
import { Avatar } from '../ui/Avatar'
import { useCallStore } from './callStore'
import { startRingtone, stopRingtone } from './ringtone'
import { useIsHidden } from './useIsHidden'
import '../styles/calls.css'

/**
 * 来电提醒：有人打进来时弹出，放铃声，可以接听或拒绝。
 * 在安卓 App 里页面在后台时什么都不做：那时由外壳弹系统来电界面，网页再响就重复了
 */
export function IncomingCall() {
  const { t } = useTranslation()
  const incoming = useCallStore((s) => s.incoming)
  const busy = useCallStore((s) => s.current !== null)
  const accepting = useCallStore((s) => s.accepting !== null)
  const hidden = useIsHidden()
  const silent = isNativeApp && hidden
  const caller = usePeople(incoming ? [incoming.callerId] : []).data?.find((p) => p.id === incoming?.callerId)

  const ringing = incoming !== null && !silent
  useEffect(() => {
    if (!ringing) return
    startRingtone()
    return stopRingtone
  }, [ringing])

  const name = caller?.displayName ?? '…'
  const kind = incoming?.kind
  // 桌面版窗口不在前台：让外壳弹系统通知、任务栏闪（旧外壳没有这个方法）。铃声照常响
  useEffect(() => {
    if (!ringing || !desktop?.ringing || document.hasFocus()) return
    desktop.ringing({
      title: t('calls.incoming', { name }),
      body: kind === 'video' ? t('calls.videoCall') : t('calls.voiceCall'),
    })
    return () => desktop?.stopRinging?.()
  }, [ringing, name, kind, t])

  if (!incoming || silent) return null
  return (
    <div className="incoming-call" role="alert">
      <Avatar name={name} seed={incoming.callerId} size={44} src={caller?.avatarUrl} />
      <div className="incoming-call-text">
        <span className="incoming-call-name name-clip">{t('calls.incoming', { name })}</span>
        <span className="incoming-call-kind">
          {busy ? t('calls.busy') : incoming.kind === 'video' ? t('calls.videoCall') : t('calls.voiceCall')}
        </span>
      </div>
      <div className="incoming-call-actions">
        <button type="button" className="btn btn-danger" onClick={() => void useCallStore.getState().decline()}>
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
    </div>
  )
}
