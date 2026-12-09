import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { SendIcon } from '../ui/icons'

/** 「测试通知」一行：右边「发送」，发完在说明里写结果。浏览器、安卓 App 共用 */
export function TestRow({ busy, tested, onTest }: { busy: boolean; tested: 'sent' | 'none' | null; onTest: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="settings-row">
      <span className="settings-row-icon">
        <SendIcon />
      </span>
      <span className="settings-row-text">
        <span className="settings-row-label">{t('notifications.testTitle')}</span>
        <span className="field-hint" role="status">
          {tested ? t(tested === 'sent' ? 'notifications.testSent' : 'notifications.testNone') : t('notifications.testHint')}
        </span>
      </span>
      <Button variant="quiet" size="small" disabled={busy} aria-label={t('notifications.test')} onClick={onTest}>
        {t('notifications.testSend')}
      </Button>
    </div>
  )
}
