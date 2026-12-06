// 安卓 App 里「通知」的这台设备部分：系统通知是外壳收的推送（谷歌或华为），不是浏览器推送
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { sendTestPush } from '../notifications/push'
import { registerNativePush, type NativePushState } from './nativePush'

export function NativePushSettings() {
  const { t } = useTranslation()
  const [state, setState] = useState<NativePushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [tested, setTested] = useState<'sent' | 'none' | null>(null)

  const check = async () => {
    setBusy(true)
    setError(null)
    setTested(null)
    try {
      setState(await registerNativePush())
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  // 打开设置时问外壳一次（外壳是外部系统：权限、推送服务都在它那里）
  useEffect(() => {
    let live = true
    registerNativePush()
      .then((next) => live && setState(next))
      .catch((e: unknown) => live && setError(e))
    return () => {
      live = false
    }
  }, [])

  const test = async () => {
    setBusy(true)
    setError(null)
    try {
      const { sent } = await sendTestPush()
      setTested(sent > 0 ? 'sent' : 'none')
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const on = state !== null && state.provider !== 'none'
  return (
    <div className="notify-device">
      <p className="field-label">{t('notifications.device')}</p>
      {state && (
        <p className={`notify-device-state${on ? ' is-on' : ''}`} role="status">
          {state.provider === 'none' ? t(`notifications.app.${state.reason}`) : t('notifications.deviceOn')}
        </p>
      )}
      <div className="profile-actions">
        {on ? (
          <Button variant="quiet" disabled={busy} onClick={() => void test()}>
            {t('notifications.test')}
          </Button>
        ) : (
          state?.provider === 'none' &&
          state.reason === 'denied' && (
            <Button variant="quiet" busy={busy} onClick={() => void check()}>
              {t('notifications.app.retry')}
            </Button>
          )
        )}
      </div>
      {tested && <p className="field-hint">{t(tested === 'sent' ? 'notifications.testSent' : 'notifications.testNone')}</p>}
      <ErrorNotice error={error} />
    </div>
  )
}
