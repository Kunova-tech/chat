import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SelectMenu } from '../ui/SelectMenu'
import { BellIcon, DownloadIcon, PowerIcon, ScissorsIcon, WindowsIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { desktop, type SnipShortcutState } from './bridge'
import { formatInstallerSize, useDesktopDownload } from './download'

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
    <>
      <div className="settings-card">
        <div className="settings-row">
          <span className="settings-row-icon">
            <BellIcon />
          </span>
          <span className="settings-row-text">
            <span className="settings-row-label">{t('desktop.notifyTitle')}</span>
            <span className="field-hint" role="status">
              {t('desktop.notifications')}
            </span>
          </span>
        </div>
        {autostart !== null && (
          <Switch
            icon={<PowerIcon />}
            checked={autostart}
            onChange={(on) => void toggle(on)}
            label={t('desktop.autostart')}
            hint={info && !info.packaged ? t('desktop.autostartDev') : t('desktop.autostartHint')}
          />
        )}
        {snip && (
          <div className="settings-row">
            <span className="settings-row-icon">
              <ScissorsIcon />
            </span>
            <span className="settings-row-text">
              <span className="settings-row-label">{t('desktop.snipShortcut')}</span>
              <span className="field-hint" role={snip.shortcut !== 'off' && !snip.registered ? 'alert' : undefined}>
                {snip.shortcut === 'off'
                  ? t('desktop.snipShortcutOffHint')
                  : snip.registered
                    ? t('desktop.snipShortcutHint', { key: snip.shortcut })
                    : t('desktop.snipShortcutTaken', { key: snip.shortcut })}
              </span>
            </span>
            <SelectMenu
              value={snip.shortcut}
              label={t('desktop.snipShortcut')}
              options={[
                ...snip.options.map((key) => ({ value: key, label: key })),
                { value: 'off', label: t('desktop.snipShortcutOff') },
              ]}
              onChange={(value) => void changeSnip(value)}
            />
          </div>
        )}
      </div>
      <ErrorNotice error={error} />
    </>
  )
}

/**
 * 「关于」里「下载」那一组：Windows 标志、标题和版本大小，右边「下载」按钮。
 * 只在 Windows 电脑的浏览器里、服务器上有安装包时显示；桌面版、App 里不显示
 */
export function DesktopDownloadHint({ title }: { title?: string }) {
  const { t } = useTranslation()
  const download = useDesktopDownload()
  if (!download) return null
  const meta = download.size
    ? t('desktop.downloadMeta', { version: download.version, size: formatInstallerSize(download.size) })
    : t('desktop.downloadMetaNoSize', { version: download.version })
  return (
    <>
      {title && <p className="settings-group-title">{title}</p>}
      <div className="settings-card">
        <div className="settings-row">
          <span className="settings-row-icon settings-row-icon-lg">
            <WindowsIcon />
          </span>
          <span className="settings-row-text">
            <span className="settings-row-label">{t('desktop.downloadTitle')}</span>
            <span className="field-hint">{t('desktop.downloadHint')}</span>
            <span className="field-hint">{meta}</span>
          </span>
          <a className="btn btn-quiet btn-small" href={download.url} download aria-label={t('desktop.downloadButton')}>
            <DownloadIcon />
            {t('desktop.downloadShort')}
          </a>
        </div>
      </div>
    </>
  )
}
