import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { forwardMessage } from '../api/conversations'
import type { Message } from '../api/types'
import { ConversationAvatar } from './ConversationAvatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { CheckIcon, HashIcon } from '../ui/icons'
import { useSendTargets } from './sendTargets'

/** 一次最多转发到几个会话，和服务器一样 */
const MAX_TARGETS = 10


/**
 * 转发一条或几条消息（手机上多选的）：从我所在的聊天和频道里选（可搜索，最多 10 个）。公告模式下我不是负责人的频道、
 * 对方已停用的私聊不列出来（服务器照样会检查）。关掉时 onClose 带上转发了几个会话，取消是 0。
 * 只在要转发时才挂上：每条消息都带一份弹窗和一堆请求太重。
 * 给了 attachmentId（看大图时点「转发」）：只转那条消息里的这一张图、这一个视频，不带字
 */
export function ForwardDialog({ messages, attachmentId, onClose }: {
  messages: Pick<Message, 'id' | 'seq'>[]
  attachmentId?: string
  onClose: (forwarded: number) => void
}) {
  const { t } = useTranslation()
  const { me, chatPeople, targets, loading } = useSendTargets()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const send = useMutation({
    // 几条时按发出的先后一条条转，到了那边顺序不乱
    mutationFn: async (ids: string[]) => {
      const ordered = [...messages].sort((a, b) => a.seq - b.seq)
      for (const m of ordered) await (attachmentId ? forwardMessage(m.id, ids, attachmentId) : forwardMessage(m.id, ids))
    },
    onSuccess: (_, ids) => onClose(ids.length),
  })
  const needle = query.trim().toLowerCase()
  const shown = needle ? targets.filter((x) => `${x.title} ${x.place ?? ''}`.toLowerCase().includes(needle)) : targets
  const toggle = (id: string) =>
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX_TARGETS ? list : [...list, id]))

  return (
    <Dialog
      open
      title={t('chat.forwardTitle')}
      onClose={() => onClose(0)}
      actions={
        <>
          <Button variant="quiet" onClick={() => onClose(0)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={picked.length === 0} busy={send.isPending} onClick={() => send.mutate(picked)}>
            {t('chat.forwardSubmit', { count: picked.length })}
          </Button>
        </>
      }
    >
      <p className="dialog-text">
        {attachmentId ? t('chat.forwardLeadMedia', { max: MAX_TARGETS })
          : messages.length > 1
          ? t('chat.forwardLeadMany', { max: MAX_TARGETS, count: messages.length })
          : t('chat.forwardLead', { max: MAX_TARGETS })}
      </p>
      <TextField
        label={t('chat.forwardSearch')}
        type="search"
        value={query}
        autoFocus
        maxLength={100}
        onChange={(e) => setQuery(e.target.value)}
      />
      {picked.length >= MAX_TARGETS && (
        <p className="dialog-text" role="status">
          {t('chat.forwardMax', { max: MAX_TARGETS })}
        </p>
      )}
      {!loading && shown.length === 0 && <p className="dialog-text">{t('chat.forwardNone')}</p>}
      <ul className="pick-list" aria-label={t('chat.forwardTitle')}>
        {shown.map(({ conversation: c, title, place }) => {
          const selected = picked.includes(c.id)
          return (
            <li key={c.id}>
              <button
                type="button"
                className={`pick-row pick-person${selected ? ' is-picked' : ''}`}
                aria-pressed={selected}
                onClick={() => toggle(c.id)}
              >
                {c.type === 'channel' ? (
                  <span className="pick-icon" aria-hidden="true">
                    <HashIcon width={16} height={16} />
                  </span>
                ) : (
                  <ConversationAvatar conversation={c} members={chatPeople} meId={me.id} title={title} size={32} />
                )}
                <span className="pick-text">
                  <span className="pick-name name-clip" title={title}>
                    {title}
                  </span>
                  {place && (
                    <span className="pick-meta name-clip" title={place}>
                      {place}
                    </span>
                  )}
                </span>
                <span className="pick-check" aria-hidden="true">
                  {selected && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorNotice error={send.error} />
    </Dialog>
  )
}
