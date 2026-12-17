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
 * 刚打开、还在问「你是谁」时：深色底、正中间的 Chat logo，和 index.html 里网页下载时的画面（.boot-splash，样式也在那里）一模一样，
 * 所以从网页下载到登录页 / 聊天列表出来，一直是同一个 logo 停在原地，中间不换成转圈
 */
export function BootLogo() {
  const { t } = useTranslation()
  return (
    <div className="boot-splash" role="status">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true">
        <defs>
          <linearGradient id="boot-logo-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#A78BFA" />
            <stop offset="1" stopColor="#6650CB" />
          </linearGradient>
        </defs>
        <path
          d="M13 6h12a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-1v4l-5-4h-6a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5Z"
          fill="none"
          stroke="#8C94A8"
          strokeWidth="1.8"
        />
        <path d="M7 2h10a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-6l-5 4v-4.2A5 5 0 0 1 2 12V7a5 5 0 0 1 5-5Z" fill="url(#boot-logo-g)" />
      </svg>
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
