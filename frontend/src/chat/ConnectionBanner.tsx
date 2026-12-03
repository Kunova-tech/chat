import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConnection } from './realtime'

/** 连接断开超过 2 秒才提示，避免一闪而过的重连也打扰人 */
export function ConnectionBanner() {
  const { t } = useTranslation()
  const status = useConnection((s) => s.status)
  const [waited, setWaited] = useState(false)

  useEffect(() => {
    if (status !== 'offline') return
    const timer = setTimeout(() => setWaited(true), 2000)
    return () => {
      clearTimeout(timer)
      setWaited(false)
    }
  }, [status])

  const show = status === 'offline' && waited

  return (
    <div className="connection-banner" role="status" aria-live="polite" hidden={!show}>
      {show && (
        <>
          <span className="connection-dot" aria-hidden="true" />
          {t('chat.reconnecting')}
        </>
      )}
    </div>
  )
}
