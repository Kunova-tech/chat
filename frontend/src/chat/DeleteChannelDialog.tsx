import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useDeleteChannel } from '../api/conversations'
import type { Conversation } from '../api/types'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'

/** 删频道前确认：消息和文件一起删，找不回来 */
export function DeleteChannelDialog({ conversation: c, open, onClose, home }: {
  conversation: Conversation
  open: boolean
  onClose: () => void
  /** 删好回到哪 */
  home: string
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const remove = useDeleteChannel(() => {
    onClose()
    navigate(home, { replace: true })
  })
  const close = () => {
    remove.reset()
    onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('chat.deleteChannelTitle', { name: c.name ?? '' })}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            busy={remove.isPending}
            onClick={() => remove.mutate(c.id)}
          >
            {t('chat.deleteChannelConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.deleteChannelBody', { count: c.memberIds.length })}</p>
      <ErrorNotice error={remove.error} />
    </Dialog>
  )
}
