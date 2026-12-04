import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'

export function FullPageLoading() {
  const { t } = useTranslation()
  return (
    <div className="full-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span className="visually-hidden">{t('common.loading')}</span>
    </div>
  )
}

/** 服务器出错或者一直不回答：说清楚是怎么回事，给一个重试按钮，不让人对着转圈的页面干等 */
export function FullPageError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="full-loading full-error" role="alert">
      <div className="full-error-box">
        <h1 className="full-error-title">{t('common.serverDown')}</h1>
        <p className="full-error-text">{t('common.serverDownHint')}</p>
        <Button busy={retrying} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      </div>
    </div>
  )
}
