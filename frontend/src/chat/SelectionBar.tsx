import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useBackClose } from '../native/backStack'
import { ArrowUpRightIcon, CloseIcon } from '../ui/icons'
import { ForwardDialog } from './ForwardDialog'
import { MAX_SELECTED, useMessageSelection } from './messageSelection'
import { useMessageStore } from './messageStore'

/**
 * 手机上多选时盖在输入框位置的一条（像 Telegram）：左边 ✕ 退出，中间「已选 n 条」，右边「转发」。
 * 安卓返回键先退出多选。离开这个会话（组件没了）时也退出
 */
export function SelectionBar({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation()
  const active = useMessageSelection((s) => s.conversationId === conversationId)
  const ids = useMessageSelection((s) => (s.conversationId === conversationId ? s.ids : null))
  const clear = useMessageSelection((s) => s.clear)
  const [forwarding, setForwarding] = useState(false)
  const [note, setNote] = useState('')
  const loaded = useMessageStore((s) => s.byConversation[conversationId]?.messages)
  useBackClose(active, clear)

  // 换了会话、离开聊天：不再选着
  useEffect(
    () => () => {
      if (useMessageSelection.getState().conversationId === conversationId) useMessageSelection.getState().clear()
    },
    [conversationId],
  )

  // 「已转发」几秒后自己消失
  useEffect(() => {
    if (!note) return
    const id = window.setTimeout(() => setNote(''), 2500)
    return () => window.clearTimeout(id)
  }, [note])

  // 选中的消息被撤回、删掉了就不算了
  const picked = (loaded ?? []).filter((m) => ids?.includes(m.id) && m.deletedAt === null)

  return createPortal(
    <>
      {active && (
        <div className="msg-select-bar" role="toolbar" aria-label={t('chat.selectBar')}>
          <button type="button" className="icon-button" aria-label={t('chat.selectCancel')} title={t('chat.selectCancel')} onClick={clear}>
            <CloseIcon width={20} height={20} />
          </button>
          <span className="msg-select-count" role="status">
            {t('chat.selectedCount', { count: picked.length })}
            {picked.length >= MAX_SELECTED && <span className="msg-select-max">{t('chat.selectMax', { max: MAX_SELECTED })}</span>}
          </span>
          <button type="button" className="msg-select-action" disabled={picked.length === 0} onClick={() => setForwarding(true)}>
            <ArrowUpRightIcon width={18} height={18} aria-hidden="true" />
            {t('chat.forward')}
          </button>
        </div>
      )}
      {forwarding && (
        <ForwardDialog
          messages={picked}
          onClose={(count) => {
            setForwarding(false)
            if (count > 0) {
              clear()
              setNote(t('chat.forwarded', { count }))
            }
          }}
        />
      )}
      {note && (
        <p className="msg-select-note" role="status">
          {note}
        </p>
      )}
    </>,
    document.body,
  )
}
