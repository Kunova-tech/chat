import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DownloadIcon } from '../ui/icons'
import { native, type UpdateStatus } from './bridge'

type State = UpdateStatus | 'checking' | null

/**
 * 「更多」里的一行（只在安卓 App 里，自己带 <li>）：写着现在的版本，点一下马上检查更新。
 * 有新版本时外壳自己弹「有新版本」的窗口；这里只写结果。旧外壳（0.2.0）没有这个接口，只显示版本和「打开 App 时会自动检查」
 */
export function AppUpdateRow() {
  const { t } = useTranslation()
  const [version, setVersion] = useState<string | null>(null)
  const [ios, setIos] = useState(false)
  const [state, setState] = useState<State>(null)

  useEffect(() => {
    void native
      ?.getInfo()
      .then((info) => {
        setVersion(info.version)
        setIos(info.platform === 'ios')
      })
      .catch(() => undefined)
  }, [])

  if (!native || !version) return null
  const check = native.checkForUpdate?.bind(native)
  if (!check) {
    // iPhone App 在 TestFlight 上：有新版时 TestFlight 自己提醒
    return (
      <li>
        <div className="me-row me-row-static">
          <DownloadIcon />
          <span className="me-row-text">
            {t('androidApp.checkUpdate')}
            <small>{t(ios ? 'iphoneApp.version' : 'androidApp.autoCheck', { version })}</small>
          </span>
        </div>
      </li>
    )
  }
  const hint = state ? t(`androidApp.${state}`, { version }) : t('androidApp.version', { version })
  return (
    <li>
      <button
        type="button"
        className="me-row"
        disabled={state === 'checking'}
        onClick={() => {
          setState('checking')
          check()
            .then((r) => setState(r.status))
            .catch(() => setState('failed'))
        }}
      >
        <DownloadIcon />
        <span className="me-row-text">
          {t('androidApp.checkUpdate')}
          <small role="status">{hint}</small>
        </span>
      </button>
    </li>
  )
}
