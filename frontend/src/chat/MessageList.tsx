import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { ApiError } from '../api/client'
import { markRead, patchConversation } from '../api/conversations'
import type { Conversation, Message, Team } from '../api/types'
import { errorMessage } from '../lib/errors'
import { formatDate } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowDownIcon, HashIcon, LockIcon } from '../ui/icons'
import { useMessageStore, type PendingMessage } from './messageStore'
import { displayName, othersIn, useMemberMap } from './names'
import { readUpTo } from './realtime'
import { catchUp, loadLatest, loadOlder, retry } from './sync'

const NO_PENDING: PendingMessage[] = []
const GROUP_WINDOW_MS = 5 * 60 * 1000
const NEAR_BOTTOM_PX = 80

const isActive = () => document.visibilityState === 'visible' && document.hasFocus()

export function MessageList({ team, conversation: c, title }: { team: Team; conversation: Conversation; title: string }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data!
  const members = useMemberMap(team.id)
  const entry = useMessageStore((s) => s.byConversation[c.id])
  const pending = useMessageStore((s) => s.pending[c.id]) ?? NO_PENDING
  const messages = entry?.messages ?? []
  const loaded = entry?.loaded ?? false
  const [loadError, setLoadError] = useState<unknown>(null)
  // 打开会话那一刻读到哪里，用来画「新消息」分隔线。之后读到哪里不影响它
  const [firstUnread] = useState(() => (c.unreadCount > 0 ? c.lastReadSeq + 1 : null))

  const scroller = useRef<HTMLDivElement>(null)
  const topSentinel = useRef<HTMLDivElement>(null)
  const divider = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  const [newBelow, setNewBelow] = useState(false)
  const anchor = useRef<{ height: number; top: number } | null>(null)
  const positioned = useRef(false)
  const loadingOlder = useRef(false)
  const [active, setActive] = useState(isActive)

  const load = () => {
    const run = useMessageStore.getState().byConversation[c.id]?.loaded ? catchUp(c.id) : loadLatest(c.id)
    run.catch(setLoadError)
  }

  // 打开会话：第一次拉最新一页，之前打开过就只补齐
  useEffect(load, [c.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const reload = () => {
    setLoadError(null)
    load()
  }

  // 自己发了消息总是滚到底
  useEffect(() => {
    const onSent = (e: Event) => {
      if ((e as CustomEvent<string>).detail === c.id) nearBottom.current = true
    }
    window.addEventListener('chat:sent', onSent)
    return () => window.removeEventListener('chat:sent', onSent)
  }, [c.id])

  useEffect(() => {
    const update = () => setActive(isActive())
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  const firstSeq = messages[0]?.seq
  const tailKey = `${messages.at(-1)?.seq ?? 0}:${pending.length}`

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !loaded) return
    if (anchor.current) {
      // 上面插入了更早的消息：保持眼前看到的内容不动
      el.scrollTop = el.scrollHeight - anchor.current.height + anchor.current.top
      anchor.current = null
      return
    }
    if (!positioned.current) {
      positioned.current = true
      if (divider.current) {
        divider.current.scrollIntoView({ block: 'center' })
        return
      }
    }
    if (nearBottom.current) {
      el.scrollTop = el.scrollHeight
    } else {
      setNewBelow(true)
    }
  }, [firstSeq, tailKey, loaded])

  // 滚到最上面时加载更早的消息
  useEffect(() => {
    const el = topSentinel.current
    if (!el || !loaded || !entry?.hasOlder) return
    const observer = new IntersectionObserver(
      ([hit]) => {
        if (!hit.isIntersecting || loadingOlder.current || !scroller.current) return
        loadingOlder.current = true
        anchor.current = { height: scroller.current.scrollHeight, top: scroller.current.scrollTop }
        loadOlder(c.id)
          .catch(setLoadError)
          .finally(() => {
            loadingOlder.current = false
            requestAnimationFrame(() => {
              anchor.current = null
            })
          })
      },
      { root: scroller.current, rootMargin: '200px 0px 0px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [c.id, loaded, entry?.hasOlder])

  const onScroll = () => {
    const el = scroller.current!
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
    nearBottom.current = near
    if (near !== atBottom) setAtBottom(near)
    if (near) setNewBelow(false)
  }

  // 在看着最新消息、窗口在前台时，标记已读（稍等一下，避免连续的消息每条都发一次请求）
  const lastSeq = Math.max(c.lastSeq, messages.at(-1)?.seq ?? 0)
  useEffect(() => {
    if (!loaded || !active || !atBottom || lastSeq <= c.lastReadSeq) return
    const timer = setTimeout(() => {
      patchConversation(client, c.id, (conv) => readUpTo(conv, lastSeq, me.id))
      markRead(c.id, lastSeq).catch(() => undefined)
    }, 300)
    return () => clearTimeout(timer)
  }, [client, c.id, c.lastReadSeq, lastSeq, loaded, active, atBottom, me.id])

  const jumpToBottom = () => {
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    setNewBelow(false)
  }

  const rows: ReactNode[] = []
  let previous: Message | undefined
  let dividerShown = false
  for (const m of messages) {
    const day = new Date(m.createdAt).toDateString()
    const newDay = !previous || new Date(previous.createdAt).toDateString() !== day
    const unreadStart = !dividerShown && firstUnread !== null && m.seq >= firstUnread && m.senderId !== me.id
    if (unreadStart) dividerShown = true
    if (newDay) rows.push(<DayDivider key={`day-${m.seq}`} iso={m.createdAt} />)
    if (unreadStart) {
      rows.push(
        <div key="unread" ref={divider} className="unread-divider" role="separator">
          <span>{t('chat.newMessages')}</span>
        </div>,
      )
    }
    const grouped =
      !!previous &&
      !newDay &&
      !unreadStart &&
      previous.senderId === m.senderId &&
      new Date(m.createdAt).getTime() - new Date(previous.createdAt).getTime() < GROUP_WINDOW_MS
    rows.push(
      <MessageRow
        key={m.seq}
        mine={m.senderId === me.id}
        grouped={grouped}
        author={displayName(members, m.senderId, t)}
        authorId={m.senderId}
        body={m.body}
        createdAt={m.createdAt}
        lang={i18n.language}
      />,
    )
    previous = m
  }

  return (
    <div className="msg-scroll" ref={scroller} onScroll={onScroll}>
      <div className="msg-column">
        <div ref={topSentinel} aria-hidden="true" />
        {loaded && !entry?.hasOlder && <Intro conversation={c} title={title} meId={me.id} />}
        {loaded && entry?.hasOlder && <p className="msg-loading-older">{t('common.loading')}</p>}
        {!loaded && !loadError && <p className="msg-loading">{t('common.loading')}</p>}
        {loadError ? (
          <div className="msg-error">
            <ErrorNotice error={loadError} />
            <Button variant="quiet" size="small" onClick={reload}>
              {t('chat.retryLoad')}
            </Button>
          </div>
        ) : null}
        <div role="log" aria-label={title} aria-live="polite" aria-relevant="additions">
          {rows}
          {pending.map((p) => (
            <PendingRow key={p.clientMsgId} pending={p} />
          ))}
        </div>
      </div>
      {newBelow && (
        <button type="button" className="jump-new" onClick={jumpToBottom}>
          <ArrowDownIcon width={16} height={16} />
          {t('chat.jumpToNew')}
        </button>
      )}
    </div>
  )
}

function time(iso: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

function fullTime(iso: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso))
}

/** 今天 / 昨天 / 具体日期 */
function dayLabel(iso: string, t: TFunction, lang: string) {
  const day = new Date(iso).toDateString()
  if (day === new Date().toDateString()) return t('chat.today')
  if (day === new Date(Date.now() - 86_400_000).toDateString()) return t('chat.yesterday')
  return formatDate(iso, lang)
}

function DayDivider({ iso }: { iso: string }) {
  const { t, i18n } = useTranslation()
  const label = dayLabel(iso, t, i18n.language)
  return (
    <div className="day-divider" role="separator">
      <span>{label}</span>
    </div>
  )
}

interface RowProps {
  mine: boolean
  grouped: boolean
  author: string
  authorId: string
  body: string
  createdAt: string
  lang: string
  status?: ReactNode
  dim?: boolean
}

/** 一条消息。内容按纯文本显示（React 会转义），不解析 HTML */
function MessageRow({ mine, grouped, author, authorId, body, createdAt, lang, status, dim }: RowProps) {
  return (
    <div className={`msg${mine ? ' is-mine' : ''}${grouped ? ' is-grouped' : ''}${dim ? ' is-pending' : ''}`}>
      {!mine && <div className="msg-avatar">{!grouped && <Avatar name={author} seed={authorId} size={36} />}</div>}
      <div className="msg-main">
        {!grouped && (
          <div className="msg-meta">
            {!mine && <span className="msg-author">{author}</span>}
            <time dateTime={createdAt} title={fullTime(createdAt, lang)}>
              {time(createdAt, lang)}
            </time>
          </div>
        )}
        <div className="msg-body">
          {mine ? <span className="visually-hidden">{author}: </span> : null}
          {body}
        </div>
        {status}
      </div>
    </div>
  )
}

function PendingRow({ pending: p }: { pending: PendingMessage }) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const discard = () => useMessageStore.getState().removePending(p.conversationId, p.clientMsgId)
  const status =
    p.status === 'sending' ? (
      <p className="msg-status">{t('chat.sending')}</p>
    ) : (
      <p className="msg-status is-failed" role="alert">
        {t('chat.failed', { reason: errorMessage(new ApiError(0, p.errorCode ?? 'unknown'), t) })}
        <button type="button" className="link-button" onClick={() => retry(p.conversationId, p.clientMsgId)}>
          {t('chat.retry')}
        </button>
        <button type="button" className="link-button" onClick={discard}>
          {t('chat.discard')}
        </button>
      </p>
    )
  return (
    <MessageRow
      mine
      grouped={false}
      author={me.displayName}
      authorId={me.id}
      body={p.body}
      createdAt={p.createdAt}
      lang={i18n.language}
      status={status}
      dim
    />
  )
}

function Intro({ conversation: c, title, meId }: { conversation: Conversation; title: string; meId: string }) {
  const { t } = useTranslation()
  const others = othersIn(c, meId)
  return (
    <div className="convo-intro">
      <span className="convo-intro-mark" aria-hidden="true">
        {c.type === 'channel' ? (
          c.isPrivate ? <LockIcon width={28} height={28} /> : <HashIcon width={28} height={28} />
        ) : (
          <Avatar name={title} seed={others[0] ?? c.id} size={56} />
        )}
      </span>
      <h2 className="convo-intro-title">{title}</h2>
      <p className="convo-intro-text">
        {c.type === 'channel'
          ? c.isDefault
            ? t('chat.introDefault', { name: title })
            : c.isPrivate
              ? t('chat.introPrivate', { name: title })
              : t('chat.introChannel', { name: title })
          : c.type === 'dm'
            ? t('chat.introDirect', { name: title })
            : t('chat.introGroup', { count: c.memberIds.length })}
      </p>
    </div>
  )
}
