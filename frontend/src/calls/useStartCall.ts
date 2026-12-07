import { useState } from 'react'
import { useCallStore } from './callStore'
import { currentPlatform, isSecureAddress, mediaErrorMessage } from './mediaErrors'

/**
 * 发起或加入通话（聊天顶部的按钮、加入条、通话记录卡片共用）。
 * 不安全的地址上不发请求，直接告诉用户换地址；已经在这个会话的通话里就只是把通话界面放大；在别的通话里先挂掉那个
 */
export function useStartCall() {
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  async function begin(conversationId: string, kind: 'voice' | 'video') {
    setNotice(null)
    setError(null)
    if (!isSecureAddress()) {
      setNotice(mediaErrorMessage(null, currentPlatform(), false))
      return
    }
    const store = useCallStore.getState()
    if (store.current?.joinInfo.conversationId === conversationId) {
      store.setMinimized(false)
      return
    }
    setBusy(true)
    try {
      if (store.current) await store.hangUp()
      await useCallStore.getState().start(conversationId, kind)
    } catch (e) {
      // 满员、会话没了、断网：显示服务器给的原因
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  function clear() {
    setNotice(null)
    setError(null)
  }

  return { begin, notice, error, busy, clear }
}
