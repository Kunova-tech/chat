import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { avatarOf, displayName, type MemberMap } from './names'
import type { Receipt } from './readReceipts'

/** 我发的消息下面那一行小字：私聊「已读」「已发送」，小群、频道、话题「已读 2/3」（点开看谁读了） */
export function ReceiptLine({ receipt, members }: { receipt: Receipt; members: MemberMap }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  if (receipt.kind !== 'group') {
    return <p className="msg-receipt">{receipt.kind === 'read' ? t('chat.receipt.read') : t('chat.receipt.sent')}</p>
  }
  const all = receipt.unreaders.length === 0
  return (
    <>
      <p className="msg-receipt">
        <button type="button" className="link-button" onClick={() => setOpen(true)}>
          {all ? t('chat.receipt.all') : t('chat.receipt.count', { read: receipt.readers.length, total: receipt.total })}
        </button>
      </p>
      <ReadByDialog open={open} onClose={() => setOpen(false)} receipt={receipt} members={members} />
    </>
  )
}

/** 谁读了、谁没读：两列，头像加名字 */
export function ReadByDialog({ open, onClose, receipt, members }: {
  open: boolean
  onClose: () => void
  receipt: Receipt
  members: MemberMap
}) {
  const { t } = useTranslation()
  const hidden = new Set(receipt.hidden)
  const column = (title: string, ids: string[]) => (
    <section className="readby-col">
      <h3 className="readby-title">
        {title} <span className="readby-count">{ids.length}</span>
      </h3>
      <ul className="readby-list" aria-label={title}>
        {ids.map((id) => (
          <li key={id} className="readby-person">
            <Avatar name={displayName(members, id, t)} seed={id} size={24} src={avatarOf(members, id)} />
            <span className="name-clip">{displayName(members, id, t)}</span>
            {hidden.has(id) && <span className="readby-note">{t('chat.receipt.off')}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <Dialog
      open={open}
      title={t('chat.receipt.title')}
      onClose={onClose}
      actions={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      <div className="readby">
        {column(t('chat.receipt.readList'), receipt.readers)}
        {column(t('chat.receipt.unreadList'), receipt.unreaders)}
      </div>
    </Dialog>
  )
}
