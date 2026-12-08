import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SelectMenu } from '../ui/SelectMenu'
import { Switch } from '../ui/Switch'
import { desktop, type SnipShortcutState } from './bridge'
import { useDesktopDownload } from './download'
import { DownloadButton } from './DownloadButton'

/** 个人资料「通知」里桌面版这一块：通知怎么来的、开机自动启动、版本号。只在桌面版里显示 */
export function DesktopSettings() {
  const { t } = useTranslation()
  const [autostart, setAutostart] = useState<boolean | null>(null)
  const [info, setInfo] = useState<{ version: string; packaged: boolean } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [snip, setSnip] = useState<SnipShortcutState | null>(null)

  useEffect(() => {
    if (!desktop) return
    void desktop.getAutostart().then(setAutostart)
    void desktop.getInfo().then(setInfo)
    // 旧外壳没有截图快捷键，这一项就不显示
    void desktop.getSnipShortcut?.().then(setSnip)
  }, [])

  const changeSnip = async (shortcut: string) => {
    if (!desktop?.setSnipShortcut) return
    setError(null)
    try {
      setSnip(await desktop.setSnipShortcut(shortcut))
    } catch (e) {
      setError(e)
    }
  }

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
      {snip && (
        <div className="quiet-block">
          <p className="field-label">{t('desktop.snipShortcut')}</p>
          <SelectMenu
            value={snip.shortcut}
            label={t('desktop.snipShortcut')}
            options={[
              ...snip.options.map((key) => ({ value: key, label: key })),
              { value: 'off', label: t('desktop.snipShortcutOff') },
            ]}
            onChange={(value) => void changeSnip(value)}
          />
          <p className="field-hint" role={snip.shortcut !== 'off' && !snip.registered ? 'alert' : undefined}>
            {snip.shortcut === 'off'
              ? t('desktop.snipShortcutOffHint')
              : snip.registered
                ? t('desktop.snipShortcutHint', { key: snip.shortcut })
                : t('desktop.snipShortcutTaken', { key: snip.shortcut })}
          </p>
        </div>
      )}
      {info && <p className="field-hint">{t('desktop.version', { version: info.version })}</p>}
      <ErrorNotice error={error} />
    </div>
  )
}

/** 网页版的「通知」里推荐装桌面版：只在 Windows 电脑的浏览器里、服务器上有安装包时显示 */
export function DesktopDownloadHint() {
  const { t } = useTranslation()
  const download = useDesktopDownload()
  if (!download) return null
  return (
    <div className="notify-device">
      <p className="field-label">{t('desktop.downloadTitle')}</p>
      <p className="field-hint">{t('desktop.downloadHint')}</p>
      <DownloadButton download={download} />
    </div>
  )
}
