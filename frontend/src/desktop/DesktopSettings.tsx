import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SelectMenu } from '../ui/SelectMenu'
import { Button } from '../ui/Button'
import { BellIcon, MinimizeIcon, MonitorIcon, PowerIcon, ScissorsIcon, SendIcon, SettingsIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { desktop, snipShortcutLabel, type SnipShortcutState } from './bridge'
import { useDesktopDownload } from './download'
import { DownloadButton } from './DownloadButton'

/** 个人资料「通知」里桌面版这一块：通知怎么来的、开机自动启动、版本号。只在桌面版里显示 */
export function DesktopSettings() {
  const { t } = useTranslation()
  const [autostart, setAutostart] = useState<boolean | null>(null)
  const [info, setInfo] = useState<{ version: string; packaged: boolean } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [snip, setSnip] = useState<SnipShortcutState | null>(null)
  // 0.2.0 起的外壳：开机打开窗口（像 Teams），这里可以改成只在托盘里。旧外壳开机都只在托盘，没有这一项
  const [background, setBackground] = useState<boolean | null>(null)
  // Mac 版（ADR-0033）没有「开机时在后台运行」，但开机也是打开窗口
  const mac = desktop?.platform === 'mac'
  const opensWindow = mac || desktop?.setStartInBackground !== undefined
  /** 说 Windows 的那几句，Mac 版换成 desktop.mac 下的 */
  const say = (key: string) => t(mac ? `desktop.mac.${key}` : `desktop.${key}`)
  const keyLabel = (key: string) => snipShortcutLabel(key, mac)
  // Mac 截图要的权限：从系统设置回来（窗口重新拿到焦点）时再看一次
  const [permissions, setPermissions] = useState<{ screen: boolean; accessibility: boolean } | null>(null)
  useEffect(() => {
    if (!desktop?.getSnipPermissions) return
    const load = () => void desktop?.getSnipPermissions?.().then(setPermissions).catch(() => undefined)
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])
  // 点了「发一条测试通知」：说明换成「弹出来了吗？没弹出来是 Windows 挡住了」
  const [tested, setTested] = useState(false)

  // 直接让外壳弹一条（不经过服务器）：Chat 在前台时 Windows 照样会弹横幅，弹不出来就是 Windows 的设置挡住了
  const sendTest = () => {
    desktop?.notify({ title: t('desktop.testTitle'), body: t('desktop.testBody'), url: '/settings/notifications', key: 'test' })
    setTested(true)
  }

  useEffect(() => {
    if (!desktop) return
    void desktop.getAutostart().then(setAutostart)
    void desktop.getStartInBackground?.().then(setBackground)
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

  const toggleBackground = async (on: boolean) => {
    if (!desktop?.setStartInBackground) return
    setError(null)
    setBackground(on)
    try {
      setBackground(await desktop.setStartInBackground(on))
    } catch (e) {
      setError(e)
      setBackground(!on)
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
            <span className="settings-row-label">{say('notifyTitle')}</span>
            <span className="field-hint" role="status">
              {say('notifications')}
            </span>
          </span>
        </div>
        <div className="settings-row">
          <span className="settings-row-icon">
            <SendIcon />
          </span>
          <span className="settings-row-text">
            <span className="settings-row-label">{t('desktop.test')}</span>
            <span className="field-hint" role="status">
              {tested ? say('testSent') : say('testHint')}
            </span>
          </span>
          <Button variant="quiet" size="small" aria-label={t('desktop.test')} onClick={sendTest}>
            {t('desktop.testSend')}
          </Button>
        </div>
        <div className="settings-row">
          <span className="settings-row-icon">
            <SettingsIcon />
          </span>
          <span className="settings-row-text">
            <span className="settings-row-label">{mac ? t('desktop.mac.settings') : t('desktop.windowsSettings')}</span>
            <span className="field-hint">
              {mac
                ? t('desktop.mac.settingsHint')
                : desktop?.openNotificationSettings
                  ? t('desktop.windowsSettingsHint')
                  : t('desktop.windowsSettingsPath')}
            </span>
          </span>
          {desktop?.openNotificationSettings && (
            <Button
              variant="quiet"
              size="small"
              aria-label={mac ? t('desktop.mac.settings') : t('desktop.windowsSettings')}
              onClick={() => desktop?.openNotificationSettings?.()}
            >
              {t('desktop.windowsSettingsOpen')}
            </Button>
          )}
        </div>
        {autostart !== null && (
          <Switch
            icon={<PowerIcon />}
            checked={autostart}
            onChange={(on) => void toggle(on)}
            label={say('autostart')}
            hint={info && !info.packaged ? t('desktop.autostartDev') : opensWindow ? say('autostartWindowHint') : t('desktop.autostartHint')}
          />
        )}
        {autostart && background !== null && (
          <Switch
            icon={<MinimizeIcon />}
            checked={background}
            onChange={(on) => void toggleBackground(on)}
            label={t('desktop.startInBackground')}
            hint={t('desktop.startInBackgroundHint')}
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
                    ? t(mac && snip.shortcut === 'Alt+A' ? 'desktop.mac.snipShortcutHint' : 'desktop.snipShortcutHint', {
                        key: keyLabel(snip.shortcut),
                      })
                    : t('desktop.snipShortcutTaken', { key: keyLabel(snip.shortcut) })}
              </span>
            </span>
            <SelectMenu
              value={snip.shortcut}
              label={t('desktop.snipShortcut')}
              options={[
                ...snip.options.map((key) => ({ value: key, label: keyLabel(key) })),
                { value: 'off', label: t('desktop.snipShortcutOff') },
              ]}
              onChange={(value) => void changeSnip(value)}
            />
          </div>
        )}
        {snip && permissions && (
          <>
            <PermissionRow
              icon={<MonitorIcon />}
              label={t('desktop.mac.screenPermission')}
              hint={permissions.screen ? t('desktop.mac.screenPermissionOn') : t('desktop.mac.screenPermissionOff')}
              granted={permissions.screen}
              onOpen={() => desktop?.openSnipPermission?.('screen')}
            />
            <PermissionRow
              icon={<ScissorsIcon />}
              label={t('desktop.mac.accessPermission')}
              hint={permissions.accessibility ? t('desktop.mac.accessPermissionOn') : t('desktop.mac.accessPermissionOff')}
              granted={permissions.accessibility}
              onOpen={() => desktop?.openSnipPermission?.('accessibility')}
            />
          </>
        )}
      </div>
      <ErrorNotice error={error} />
    </>
  )
}

/** Mac 截图要的一个权限：开了没有，没开时右边是「打开」（去系统设置） */
function PermissionRow(props: { icon: ReactNode; label: string; hint: string; granted: boolean; onOpen: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="settings-row">
      <span className="settings-row-icon">{props.icon}</span>
      <span className="settings-row-text">
        <span className="settings-row-label">{props.label}</span>
        <span className="field-hint" role="status">
          {props.hint}
        </span>
      </span>
      {!props.granted && (
        <Button variant="quiet" size="small" aria-label={props.label} onClick={props.onOpen}>
          {t('desktop.windowsSettingsOpen')}
        </Button>
      )}
    </div>
  )
}

/**
 * 「关于」里「下载」那一组：标题、一句说明，下面是和登录页一样的下载牌（Windows / Mac 标志、版本、大小），Mac 版再加第一次怎么打开。
 * 只在 Windows、Mac 电脑的浏览器里、服务器上有安装包时显示；桌面版、App 里不显示
 */
export function DesktopDownloadHint({ title }: { title?: string }) {
  const { t } = useTranslation()
  const download = useDesktopDownload()
  if (!download) return null
  return (
    <>
      {title && <p className="settings-group-title">{title}</p>}
      <div className="settings-card settings-download">
        <p className="settings-download-title">{t(download.platform === 'mac' ? 'desktop.mac.downloadTitle' : 'desktop.downloadTitle')}</p>
        <p className="field-hint">{t(download.platform === 'mac' ? 'desktop.mac.downloadHint' : 'desktop.downloadHint')}</p>
        <DownloadButton download={download} className="settings-download-cta" />
        {download.platform === 'mac' && <p className="field-hint">{t('desktop.mac.firstOpen')}</p>}
      </div>
    </>
  )
}
