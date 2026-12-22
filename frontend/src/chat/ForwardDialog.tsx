import { useMutation } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { forwardMessage } from '../api/conversations'
import type { Message } from '../api/types'
import { uuid } from '../lib/uuid'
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
 * 几条里有的没发成、或者中途取消：弹窗留着，说清楚发出了几条；再点「转发」只发剩下的，发过的不重复。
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
  // 发成了的（消息 + 会话），再点「转发」时跳过；batchId 让服务器认得出重试（发成了、只是回应丢了的不再发一遍）
  const sent = useRef(new Set<string>())
  const [batchId] = useState(uuid)
  /** 点了取消：正在发的这条收不回来，等它有结果，后面的不发了 */
  const [stopping, setStopping] = useState(false)
  const stop = useRef(false)
  const [partly, setPartly] = useState<{ sent: number; left: number } | null>(null)
  const send = useMutation({
    // 几条时按发出的先后一条条转，到了那边顺序不乱
    mutationFn: async (ids: string[]) => {
      const ordered = [...messages].sort((a, b) => a.seq - b.seq)
      const todo = (m: { id: string }) => ids.filter((id) => !sent.current.has(`${m.id} ${id}`))
      const left = () => ordered.filter((m) => todo(m).length > 0).length
      stop.current = false
      setPartly(null)
      try {
        for (const m of ordered) {
          const targets = todo(m)
          if (targets.length === 0) continue
          if (stop.current) break
          await forwardMessage(m.id, targets, batchId, attachmentId)
          for (const id of targets) sent.current.add(`${m.id} ${id}`)
        }
        return left() === 0
      } finally {
        const rest = left()
        if (rest > 0 && rest < ordered.length) setPartly({ sent: ordered.length - rest, left: rest })
        setStopping(false)
      }
    },
    onSuccess: (all, ids) => {
      if (all) onClose(ids.length)
    },
  })
  const needle = query.trim().toLowerCase()
  const shown = needle ? targets.filter((x) => `${x.title} ${x.place ?? ''}`.toLowerCase().includes(needle)) : targets
  const toggle = (id: string) => {
    // 换了会话，「还剩几条」就不对了
    setPartly(null)
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX_TARGETS ? list : [...list, id]))
  }
  /** 取消、Esc、点外面。正在发：先停下，等手上这条的结果；再点一次就不等了 */
  const close = () => {
    if (send.isPending && !stop.current) {
      stop.current = true
      setStopping(true)
      return
    }
    onClose(0)
  }

  return (
    <Dialog
      open
      title={t('chat.forwardTitle')}
      onClose={close}
      holdOpen={send.isPending}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t(stopping ? 'chat.forwardStopWaiting' : 'common.cancel')}
          </Button>
          <Button disabled={picked.length === 0 || stopping} busy={send.isPending} onClick={() => send.mutate(picked)}>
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
      {(stopping || partly) && (
        <p className="dialog-text" role="status">
          {stopping ? t('chat.forwardStopping') : t('chat.forwardPartly', partly!)}
        </p>
      )}
      <ErrorNotice error={send.error} />
    </Dialog>
  )
}
