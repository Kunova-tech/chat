import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { clearHistory } from './sync'

/**
 * 清空聊天记录（只有私聊和小群）：只是自己这边清空，别人不受影响；聊天还在，之后的新消息照常出现。
 * 我在别的设备上也跟着清空。不能恢复。
 */
export function ClearHistoryDialog({ conversationId, open, onClose }: {
  conversationId: string
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const close = () => {
    setError(null)
    onClose()
  }

  const clear = async () => {
    setError(null)
    setBusy(true)
    try {
      await clearHistory(conversationId)
      onClose()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={t('chat.clearHistoryTitle')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={busy} onClick={() => void clear()}>
            {t('chat.clearHistoryConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.clearHistoryBody')}</p>
      <ErrorNotice error={error} />
    </Dialog>
  )
}
