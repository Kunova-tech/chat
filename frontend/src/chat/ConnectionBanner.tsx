import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConnection } from './realtime'

/** 连接断开超过 2 秒才提示，避免一闪而过的重连也打扰人 */
const OFFLINE_WAIT_MS = 2000
/**
 * 一直连不上（打开 Chat 时就没网，看的是本机缓存，chat/localCache.ts）：还没连上过时状态是 connecting，
 * 平时一秒内就连上了，等这么久还没连上就是断网，也提示（不然看着存着的聊天，以为在线）
 */
const CONNECTING_WAIT_MS = 6000

export function ConnectionBanner() {
  const { t } = useTranslation()
  const status = useConnection((s) => s.status)
  const [waited, setWaited] = useState(false)

  useEffect(() => {
    if (status === 'online') return
    const timer = setTimeout(() => setWaited(true), status === 'offline' ? OFFLINE_WAIT_MS : CONNECTING_WAIT_MS)
    return () => {
      clearTimeout(timer)
      setWaited(false)
    }
  }, [status])

  const show = status !== 'online' && waited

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
