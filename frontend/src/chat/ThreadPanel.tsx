import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Conversation } from '../api/types'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CloseIcon } from '../ui/icons'
import { Composer } from './Composer'
import { MessageItem } from './MessageItem'
import { PendingRow } from './MessageList'
import { repliesOf, useMessageStore, type PendingMessage } from './messageStore'
import type { MemberMap } from './names'
import { loadThread } from './sync'

const NO_PENDING: PendingMessage[] = []

interface Props {
  conversation: Conversation
  rootId: string
  members: MemberMap
  title: string
  onClose: () => void
}

/** 回复串：右边的面板（手机上占满屏幕）。上面是原消息，下面是按顺序的回复 */
export function ThreadPanel({ conversation: c, rootId, members, title, onClose }: Props) {
  const { t } = useTranslation()
  const all = useMessageStore((s) => s.byConversation[c.id]?.messages)
  const loaded = useMessageStore((s) => !!s.byConversation[c.id]?.threadsLoaded[rootId])
  const allPending = useMessageStore((s) => s.pending[c.id]) ?? NO_PENDING
  const root = useMemo(() => all?.find((m) => m.id === rootId), [all, rootId])
  const replies = useMemo(() => repliesOf(all ?? [], rootId), [all, rootId])
  const pending = useMemo(() => allPending.filter((p) => p.threadRootId === rootId), [allPending, rootId])
  const [error, setError] = useState<unknown>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    loadThread(c.id, rootId).catch(setError)
  }, [c.id, rootId])
  const reload = () => {
    setError(null)
    loadThread(c.id, rootId).catch(setError)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]') && panel.current?.contains(document.activeElement)) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    const onSent = (e: Event) => {
      if ((e as CustomEvent<string>).detail === rootId) nearBottom.current = true
    }
    window.addEventListener('chat:sent', onSent)
    return () => window.removeEventListener('chat:sent', onSent)
  }, [rootId])

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight
  }, [replies.length, pending.length, loaded])

  const onScroll = () => {
    const el = scroller.current!
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  return (
    <aside ref={panel} className="thread" aria-label={t('chat.threadTitle')}>
      <header className="thread-head">
        <div className="thread-head-text">
          <h2 className="thread-title">{t('chat.threadTitle')}</h2>
          <p className="thread-sub">{title}</p>
        </div>
        <button type="button" className="icon-button icon-button-small" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <div className="thread-scroll" ref={scroller} onScroll={onScroll}>
        {error ? (
          <div className="msg-error">
            <ErrorNotice error={error} />
            <Button variant="quiet" size="small" onClick={reload}>
              {t('chat.retryLoad')}
            </Button>
          </div>
        ) : null}
        {root ? (
          <>
            <MessageItem message={root} grouped={false} members={members} inThread active={activeId === root.id} onActivate={setActiveId} />
            <div className="thread-divider" role="separator">
              <span>{root.replyCount > 0 ? t(root.replyCount === 1 ? 'chat.replyOne' : 'chat.replyCount', { count: root.replyCount }) : t('chat.noReplies')}</span>
            </div>
            {!loaded && !error && <p className="msg-loading">{t('common.loading')}</p>}
            <div role="log" aria-label={t('chat.threadTitle')} aria-live="polite" aria-relevant="additions">
              {replies.map((m, i) => {
                const previous = replies[i - 1]
                const grouped =
                  !!previous &&
                  previous.senderId === m.senderId &&
                  new Date(m.createdAt).getTime() - new Date(previous.createdAt).getTime() < 5 * 60 * 1000
                return (
                  <MessageItem
                    key={m.id}
                    message={m}
                    grouped={grouped}
                    members={members}
                    inThread
                    active={activeId === m.id}
                    onActivate={setActiveId}
                  />
                )
              })}
              {pending.map((p) => (
                <PendingRow key={p.clientMsgId} pending={p} members={members} />
              ))}
            </div>
          </>
        ) : (
          !error && <p className="msg-loading">{loaded ? t('chat.threadGone') : t('common.loading')}</p>
        )}
      </div>
      {root && !root.deletedAt && (
        <Composer conversation={c} members={members} threadRootId={rootId} placeholder={t('chat.placeholderReply')} />
      )}
    </aside>
  )
}
