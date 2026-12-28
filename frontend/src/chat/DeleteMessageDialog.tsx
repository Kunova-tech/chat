import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchMessages } from '../api/conversations'
import type { Message } from '../api/types'
import { passed } from '../lib/serverClock'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { useLiveMessage, type MediaSource } from './mediaSource'
import { hideForMe, recall } from './sync'

/** 还能为所有人撤回：自己发的，没撤回过，也没过撤回的时限（按服务器时间；卡在边上时服务器回 409，弹窗里提示） */
function canRecall(message: Message, mine: boolean) {
  return mine && message.deletedAt === null && !passed(message.recallableUntil)
}

/**
 * 消息菜单里的「删除」，和多选条上的「删除」（参照 WhatsApp）：
 * - 都是自己的消息、都还能撤回：两个选择，「为所有人撤回」（大家都看不到）和「只对我删除」（只是自己这边没了）；
 * - 有别人的消息、或者有过了撤回时限的：只能只对我删除。
 * 只对我删除不改消息本身，别人照常看得到；我在别的设备上也跟着消失。
 * onDone 只在删成了时调用（多选条拿它退出多选）；notes 是正文下面多说的几句
 */
export function DeleteMessageDialog({ messages, meId, open, onClose, onDone, notes }: {
  messages: Message[]
  meId: string
  open: boolean
  onClose: () => void
  onDone?: () => void
  notes?: string[]
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<'recall' | 'hide' | null>(null)
  const [error, setError] = useState<unknown>(null)
  const many = messages.length > 1
  const recallable = messages.length > 0 && messages.every((m) => canRecall(m, m.senderId === meId))

  const run = async (kind: 'recall' | 'hide') => {
    setError(null)
    setBusy(kind)
    try {
      if (kind === 'hide') await hideForMe(messages)
      // 撤回没有批量接口：一条条撤，哪条失败（比如刚好过了时限）就停下来提示，撤成了的已经撤了
      else for (const m of messages) await recall(m)
      onClose()
      onDone?.()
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
      title={many ? t('chat.deleteTitleMany', { count: messages.length }) : t('chat.deleteTitle')}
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
      <p className="dialog-text">
        {many
          ? recallable ? t('chat.deleteBodyRecallableMany') : t('chat.deleteBodyMany')
          : recallable ? t('chat.deleteBodyRecallable') : t('chat.deleteBody')}
      </p>
      {notes?.map((note) => <p key={note} className="dialog-text">{note}</p>)}
      <ErrorNotice error={error} />
    </Dialog>
  )
}

/**
 * 从「文件」页、看大图里删除：文件、图片、网址都跟着它那条消息走，删的是整条消息，同一条里还有别的东西时说清楚。
 * 那条消息本机可能没拉到（很早以前的），先问服务器要，才知道还能不能撤回、里面还有什么
 */
export function DeleteSharedDialog({ source, link = false, meId, onClose, onDone }: {
  source: MediaSource
  /** 删的是「链接」里的网址，不是文件 */
  link?: boolean
  meId: string
  onClose: () => void
  onDone?: () => void
}) {
  const { t } = useTranslation()
  const live = useLiveMessage(source)
  // 先记住：点了删除，本机那条马上就没了，弹窗还要等服务器回答
  const [kept, setKept] = useState(live)
  const asked = useQuery({
    queryKey: ['message-to-delete', source.messageId],
    queryFn: async () => {
      const page = await fetchMessages(source.conversationId, { before: source.seq + 1, limit: 1 })
      return page.messages.find((m) => m.id === source.messageId) ?? null
    },
    enabled: !live && !kept,
    gcTime: 0,
  })
  const found = live ?? asked.data
  if (found && found !== kept) setKept(found)
  const message = found ?? kept
  // 别处刚删掉、撤回了：没有东西可删
  const gone = !live && asked.data === null && !kept
  useEffect(() => {
    if (!gone) return
    onClose()
    onDone?.()
  }, [gone, onClose, onDone])

  if (!message) {
    return (
      <Dialog open={asked.isError} title={t('chat.deleteTitle')} onClose={onClose}
        actions={<Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>}>
        <ErrorNotice error={asked.error} />
      </Dialog>
    )
  }
  const files = message.attachments?.length ?? 0
  const notes = link
    ? [t('shared.deleteLinkNote')]
    : [files > 1 && t('shared.deleteFilesNote', { count: files }), message.body.trim() !== '' && t('shared.deleteTextNote')]
  return <DeleteMessageDialog messages={[message]} meId={meId} open onClose={onClose} onDone={onDone} notes={notes.filter((x) => typeof x === 'string')} />
}
