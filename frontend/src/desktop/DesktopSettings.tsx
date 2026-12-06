import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorNotice } from '../ui/ErrorNotice'
import { Switch } from '../ui/Switch'
import { desktop } from './bridge'
import { useGetAppKind } from './download'
import { GetAppButton } from './DownloadButton'

/** 个人资料「通知」里桌面版这一块：通知怎么来的、开机自动启动、版本号。只在桌面版里显示 */
export function DesktopSettings() {
  const { t } = useTranslation()
  const [autostart, setAutostart] = useState<boolean | null>(null)
  const [info, setInfo] = useState<{ version: string; packaged: boolean } | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    if (!desktop) return
    void desktop.getAutostart().then(setAutostart)
    void desktop.getInfo().then(setInfo)
  }, [])

  const toggle = async (on: boolean) => {
    if (!desktop) return
    setError(null)
    setAutostart(on)
    try {
      setAutostart(await desktop.setAutostart(on))
    } catch (e) {
      setError(e)
      setAutostart(!on)
    }
  }

  return (
    <div className="notify-device">
      <p className="field-label">{t('notifications.device')}</p>
      <p className="notify-device-state is-on" role="status">
        {t('desktop.notifications')}
      </p>
      {autostart !== null && (
        <div className="quiet-block">
          <Switch
            checked={autostart}
            onChange={(on) => void toggle(on)}
            label={t('desktop.autostart')}
            hint={info && !info.packaged ? t('desktop.autostartDev') : t('desktop.autostartHint')}
          />
        </div>
      )}
      {info && <p className="field-hint">{t('desktop.version', { version: info.version })}</p>}
      <ErrorNotice error={error} />
    </div>
  )
}

/** 网页版的「通知」里推荐装应用：浏览器能安装为应用时推荐它，否则在 Windows 上推荐桌面版安装包；已经在应用里不显示 */
export function DesktopDownloadHint() {
  const { t } = useTranslation()
  const kind = useGetAppKind()
  if (!kind) return null
  return (
    <div className="notify-device">
      <p className="field-label">{t(kind === 'install' ? 'desktop.installTitle' : 'desktop.downloadTitle')}</p>
      <p className="field-hint">{t(kind === 'install' ? 'desktop.installHint' : 'desktop.downloadHint')}</p>
      <GetAppButton />
    </div>
  )
}
