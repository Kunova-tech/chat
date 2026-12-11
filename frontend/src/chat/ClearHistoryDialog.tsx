import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { clearHistory, removeChat } from './sync'

/**
 * 只对自己（私聊和小群），别人不受影响，我的其他设备跟着变，不能恢复：
 * - clear 清空聊天记录：聊天留在列表里，之后的新消息照常显示；
 * - remove 删除聊天：记录一起清空，聊天从列表里拿掉，有人再发消息、自己再找他聊天时回来。
 */
export function ClearHistoryDialog({ conversationId, mode = 'clear', open, onClose, onCleared }: {
  conversationId: string
  mode?: 'clear' | 'remove'
  open: boolean
  onClose: () => void
  /** 成功以后（会话页用它回到聊天首页） */
  onCleared?: () => void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const close = () => {
    setError(null)
    onClose()
  }

  const run = async () => {
    setError(null)
    setBusy(true)
    try {
      if (mode === 'remove') {
        await removeChat(conversationId, () => {
          onClose()
          onCleared?.()
        })
      } else {
        await clearHistory(conversationId)
        onClose()
        onCleared?.()
      }
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const remove = mode === 'remove'
  return (
    <Dialog
      open={open}
      title={t(remove ? 'chat.removeChatTitle' : 'chat.clearHistoryTitle')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={busy} onClick={() => void run()}>
            {t(remove ? 'chat.removeChatConfirm' : 'chat.clearHistoryConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t(remove ? 'chat.removeChatBody' : 'chat.clearHistoryBody')}</p>
      <ErrorNotice error={error} />
    </Dialog>
  )
}
