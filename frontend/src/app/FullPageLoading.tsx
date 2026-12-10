import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { serverDownRetry } from './serverDownRetry'

export function FullPageLoading() {
  const { t } = useTranslation()
  return (
    <div className="full-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span className="visually-hidden">{t('common.loading')}</span>
    </div>
  )
}

/**
 * 服务器出错或者一直不回答：说清楚是怎么回事，给一个重试按钮，不让人对着转圈的页面干等。
 * 也会自己接着试：每隔几秒、网络恢复时、App 切回前台时。上线时后端重启那几秒碰上了，服务器一好页面就自己回来，不用点、不用重启
 */
export function FullPageError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation()
  const latest = useRef({ onRetry, retrying })
  useEffect(() => {
    latest.current = { onRetry, retrying }
  })
  useEffect(() => {
    const again = () => {
      if (!latest.current.retrying) latest.current.onRetry()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') again()
    }
    const timer = window.setInterval(again, serverDownRetry.everyMs)
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', again)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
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
