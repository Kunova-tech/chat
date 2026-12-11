import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Message } from '../api/types'
import { passed } from '../lib/serverClock'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { hideForMe, recall } from './sync'

/** 还能为所有人撤回：自己发的，没撤回过，也没过撤回的时限（按服务器时间；卡在边上时服务器回 409，弹窗里提示） */
function canRecall(message: Message, mine: boolean) {
  return mine && message.deletedAt === null && !passed(message.recallableUntil)
}

/**
 * 消息菜单里的「删除」（参照 WhatsApp）：
 * - 自己的消息、还能撤回：两个选择，「为所有人撤回」（大家都看不到）和「只对我删除」（只是自己这边没了）；
 * - 别人的消息、或者过了撤回时限：只能只对我删除。
 * 只对我删除不改消息本身，别人照常看得到；我在别的设备上也跟着消失。
 */
export function DeleteMessageDialog({ message, mine, open, onClose }: {
  message: Message
  mine: boolean
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<'recall' | 'hide' | null>(null)
  const [error, setError] = useState<unknown>(null)
  const recallable = canRecall(message, mine)

  const run = async (kind: 'recall' | 'hide') => {
    setError(null)
    setBusy(kind)
    try {
      await (kind === 'recall' ? recall(message) : hideForMe(message))
      onClose()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const close = () => {
    setError(null)
    onClose()
  }

  return (
    <Dialog
      open={open}
      title={t('chat.deleteTitle')}
      onClose={close}
      className={recallable ? 'delete-message-dialog' : undefined}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          {recallable ? (
            <>
              <Button variant="quiet" busy={busy === 'hide'} disabled={busy !== null} onClick={() => void run('hide')}>
                {t('chat.deleteForMe')}
              </Button>
              <Button variant="danger" busy={busy === 'recall'} disabled={busy !== null} onClick={() => void run('recall')}>
                {t('chat.recallForEveryone')}
              </Button>
            </>
          ) : (
            <Button variant="danger" busy={busy === 'hide'} disabled={busy !== null} onClick={() => void run('hide')}>
              {t('chat.deleteConfirm')}
            </Button>
          )}
        </>
      }
    >
      <p className="dialog-text">{recallable ? t('chat.deleteBodyRecallable') : t('chat.deleteBody')}</p>
      <ErrorNotice error={error} />
    </Dialog>
  )
}
