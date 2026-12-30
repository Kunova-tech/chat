import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { useReadTimes } from '../api/conversations'
import { PersonAvatar } from './PersonAvatar'
import { Dialog } from '../ui/Dialog'
import { CloseIcon } from '../ui/icons'
import { editedTime, fullTime } from './messageFormat'
import { avatarOf, displayName, type MemberMap } from './names'
import type { Receipt } from './readReceipts'

/** 几点读的：今天的只写钟点，更早的带日期；鼠标停上去是完整的时间 */
function ReadTime({ at }: { at: string }) {
  const lang = useTranslation().i18n.language
  return (
    <time className="read-time" dateTime={at} title={fullTime(at, lang)}>
      {editedTime(at, lang, undefined, true)}
    </time>
  )
}

/** 私聊「已读 09:18」。以前读的不知道几点，只写「已读」 */
function DmRead({ messageId }: { messageId: string }) {
  const { t } = useTranslation()
  const at = useReadTimes(messageId, 1)?.values().next().value
  return (
    <p className="msg-receipt">
      <span>{t('chat.receipt.read')}</span>
      {at && <> <ReadTime at={at} /></>}
    </p>
  )
}

/** 我发的消息下面那一行小字：私聊「已读 09:18」「已发送」，小群、频道、话题「已读 2/3」（点开看谁读了） */
export function ReceiptLine({ receipt, members }: { receipt: Receipt; members: MemberMap }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  if (receipt.kind === 'read') return <DmRead messageId={receipt.messageId} />
  if (receipt.kind === 'sent') return <p className="msg-receipt">{t('chat.receipt.sent')}</p>
  const all = receipt.unreaders.length === 0
  return (
    <>
      <p className="msg-receipt">
        <button type="button" className="link-button" onClick={() => setOpen(true)}>
          {all ? t('chat.receipt.all') : t('chat.receipt.count', { read: receipt.readers.length, total: receipt.total })}
        </button>
      </p>
      {open && <ReadByDialog open onClose={() => setOpen(false)} receipt={receipt} members={members} />}
    </>
  )
}

/** 谁读了、谁没读：顶上一条进度，「已读 / 未读」分段切换，一次看一张名单（名字长也不会被挤断）；读了的人右边写几点读的 */
export function ReadByDialog({ open, onClose, receipt, members }: {
  open: boolean
  onClose: () => void
  receipt: Receipt
  members: MemberMap
}) {
  const { t } = useTranslation()
  const times = useReadTimes(receipt.messageId, receipt.readers.length)
  // 还没人读时先看未读的；都读了只有一张名单，不用切换
  const [tab, setTab] = useState<'read' | 'unread'>(receipt.readers.length > 0 ? 'read' : 'unread')
  const all = receipt.unreaders.length === 0
  const shown = all ? 'read' : tab
  const ids = shown === 'read' ? receipt.readers : receipt.unreaders
  const percent = receipt.total > 0 ? Math.round((receipt.readers.length / receipt.total) * 100) : 0
  const tabName = (key: 'read' | 'unread') => t(key === 'read' ? 'chat.receipt.readList' : 'chat.receipt.unreadList')
  // 名单区按长的那张定高：切换已读 / 未读时弹窗不跳
  const rows = { '--readby-rows': Math.max(1, receipt.readers.length, receipt.unreaders.length) } as CSSProperties
  return (
    <Dialog
      open={open}
      title={all ? t('chat.receipt.all') : t('chat.receipt.count', { read: receipt.readers.length, total: receipt.total })}
      onClose={onClose}
      className="readby-dialog"
    >
      <button type="button" className="icon-button icon-button-small readby-close" aria-label={t('common.close')} onClick={onClose}>
        <CloseIcon width={16} height={16} />
      </button>
      <div className="readby-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </div>
      {!all && (
        <div className="segmented readby-tabs">
          {(['read', 'unread'] as const).map((key) => (
            <label key={key}>
              <input type="radio" name="readby-tab" checked={tab === key} onChange={() => setTab(key)} />
              <span>
                {tabName(key)} <span className="readby-count">{key === 'read' ? receipt.readers.length : receipt.unreaders.length}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {ids.length === 0 ? (
        <p className="readby-empty" style={rows}>{t('chat.receipt.nobodyRead')}</p>
      ) : (
        <ul className="readby-list" style={rows} aria-label={tabName(shown)}>
          {ids.map((id) => {
            const at = shown === 'read' ? times?.get(id) : undefined
            return (
              <li key={id} className="readby-person">
                <PersonAvatar name={displayName(members, id, t)} userId={id} size={32} src={avatarOf(members, id)} />
                <span className="name-clip" title={displayName(members, id, t)}>
                  {displayName(members, id, t)}
                </span>
                {at && <ReadTime at={at} />}
              </li>
            )
          })}
        </ul>
      )}
    </Dialog>
  )
}
