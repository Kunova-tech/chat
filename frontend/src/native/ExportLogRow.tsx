import { useTranslation } from 'react-i18next'
import { FileIcon } from '../ui/icons'
import { native } from './bridge'

/**
 * 「更多」里的一行（只在 iPhone App 里，自己带 <li>）：导出外壳的日志。没有 Mac 调试，
 * 来电、推送出问题时让同事点这里，用系统的分享面板把日志发给开发
 */
export function ExportLogRow() {
  const { t } = useTranslation()
  const exportLog = native?.exportLog?.bind(native)
  if (!exportLog) return null
  return (
    <li>
      <button type="button" className="me-row" onClick={() => void exportLog().catch(() => undefined)}>
        <FileIcon />
        <span className="me-row-text">
          {t('iphoneApp.exportLog')}
          <small>{t('iphoneApp.exportLogHint')}</small>
        </span>
      </button>
    </li>
  )
}
