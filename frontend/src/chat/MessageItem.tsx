import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { REACTION_EMOJI, type Message } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PencilIcon, ReplyIcon, SmileIcon, UndoIcon } from '../ui/icons'
import { fullTime, MENTION_ALL_LABELS, mentionTokens, time, type Token } from './messageFormat'
import { displayName, type MemberMap } from './names'
import { mentionsMe } from './realtime'
import { edit, recall, toggleReaction } from './sync'

interface BubbleProps {
  mine: boolean
  grouped: boolean
  author: string
  authorId: string
  createdAt: string
  lang: string
  children: ReactNode
  /** 气泡下面：表情、回复数、发送状态 */
  below?: ReactNode
  /** 鼠标移上去出现的操作 */
  tools?: ReactNode
  dim?: boolean
  mentioned?: boolean
  active?: boolean
  onTap?: () => void
}

/** 一条消息的外观。内容按纯文本显示（React 会转义），不解析 HTML */
export function Bubble({ mine, grouped, author, authorId, createdAt, lang, children, below, tools, dim, mentioned, active, onTap }: BubbleProps) {
  const classes = ['msg', mine && 'is-mine', grouped && 'is-grouped', dim && 'is-pending', mentioned && 'is-mentioned', active && 'is-active']
  return (
    <div className={classes.filter(Boolean).join(' ')}>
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
        <div className="msg-bubble-wrap">
          {/* 手机上没有鼠标悬停：点一下气泡显示操作 */}
          <div className="msg-body" onClick={onTap}>
            {mine ? <span className="visually-hidden">{author}: </span> : null}
            {children}
          </div>
          {tools}
        </div>
        {below}
      </div>
    </div>
  )
}

/** 把正文里被 @ 的名字标出来。只标真的 @ 了的人（mentionIds），不猜 */
export function MessageText({ body, tokens }: { body: string; tokens: Token[] }) {
  if (tokens.length === 0) return <>{body}</>
  const sorted = [...tokens].sort((a, b) => b.text.length - a.text.length)
  const parts: ReactNode[] = []
  let i = 0
  let plain = ''
  while (i < body.length) {
    const hit = body[i] === '@' ? sorted.find((tk) => body.startsWith(tk.text, i)) : undefined
    if (hit) {
      if (plain) parts.push(plain)
      plain = ''
      parts.push(
        <span key={i} className={`mention${hit.me ? ' is-me' : ''}`}>
          {hit.text}
        </span>,
      )
      i += hit.text.length
    } else {
      plain += body[i]
      i++
    }
  }
  if (plain) parts.push(plain)
  return <>{parts}</>
}

interface ItemProps {
  message: Message
  grouped: boolean
  members: MemberMap
  /** 在回复串面板里：不显示「回复」和回复数 */
  inThread?: boolean
  onOpenThread?: (rootId: string) => void
  active: boolean
  onActivate: (id: string | null) => void
}

export function MessageItem({ message: m, grouped, members, inThread, onOpenThread, active, onActivate }: ItemProps) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const mine = m.senderId === me.id
  const deleted = m.deletedAt !== null
  const [editing, setEditing] = useState(false)
  const [picker, setPicker] = useState(false)
  const [confirmRecall, setConfirmRecall] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const author = displayName(members, m.senderId, t)

  const run = async (action: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await action()
      return true
    } catch (e) {
      setError(e)
      return false
    } finally {
      setBusy(false)
    }
  }

  const react = (emoji: string) => {
    setPicker(false)
    void run(() => toggleReaction(m, emoji, me.id))
  }

  const tools =
    deleted || editing ? null : (
      <div className="msg-tools" role="toolbar" aria-label={t('chat.messageActions')}>
        <div className="msg-tool-wrap">
          <button
            type="button"
            className="msg-tool"
            aria-label={t('chat.react')}
            title={t('chat.react')}
            aria-expanded={picker}
            onClick={() => setPicker((v) => !v)}
          >
            <SmileIcon width={16} height={16} />
          </button>
          {picker && <EmojiPicker onPick={react} onClose={() => setPicker(false)} />}
        </div>
        {!inThread && onOpenThread && (
          <button type="button" className="msg-tool" aria-label={t('chat.reply')} title={t('chat.reply')} onClick={() => onOpenThread(m.id)}>
            <ReplyIcon width={16} height={16} />
          </button>
        )}
        {mine && (
          <button type="button" className="msg-tool" aria-label={t('chat.edit')} title={t('chat.edit')} onClick={() => setEditing(true)}>
            <PencilIcon width={16} height={16} />
          </button>
        )}
        {mine && (
          <button
            type="button"
            className="msg-tool"
            aria-label={t('chat.recall')}
            title={t('chat.recall')}
            onClick={() => setConfirmRecall(true)}
          >
            <UndoIcon width={16} height={16} />
          </button>
        )}
      </div>
    )

  const below = (
    <>
      {!deleted && m.reactions.length > 0 && (
        <div className="reactions">
          {m.reactions.map((r) => {
            const pressed = r.userIds.includes(me.id)
            const names = r.userIds.map((id) => (id === me.id ? t('chat.youShort') : displayName(members, id, t)))
            return (
              <button
                key={r.emoji}
                type="button"
                className={`reaction${pressed ? ' is-mine' : ''}`}
                aria-pressed={pressed}
                title={t('chat.reactedBy', { names: names.join(t('chat.nameSeparator')), emoji: r.emoji })}
                disabled={busy}
                onClick={() => react(r.emoji)}
              >
                <span aria-hidden="true">{r.emoji}</span>
                <span className="reaction-count">{r.userIds.length}</span>
                <span className="visually-hidden">{t('chat.reactedBy', { names: names.join(t('chat.nameSeparator')), emoji: r.emoji })}</span>
              </button>
            )
          })}
        </div>
      )}
      {!inThread && m.replyCount > 0 && onOpenThread && (
        <button type="button" className="reply-summary" onClick={() => onOpenThread(m.id)}>
          <ReplyIcon width={14} height={14} />
          {t(m.replyCount === 1 ? 'chat.replyOne' : 'chat.replyCount', { count: m.replyCount })}
          {m.lastReplyAt && <span className="reply-summary-time">{t('chat.lastReply', { time: time(m.lastReplyAt, i18n.language) })}</span>}
        </button>
      )}
      {error ? <ErrorNotice error={error} /> : null}
    </>
  )

  return (
    <>
      <Bubble
        mine={mine}
        grouped={grouped}
        author={author}
        authorId={m.senderId}
        createdAt={m.createdAt}
        lang={i18n.language}
        tools={tools}
        below={below}
        mentioned={!deleted && mentionsMe(m, me.id)}
        active={active}
        onTap={() => onActivate(active ? null : m.id)}
      >
        {deleted ? (
          <span className="msg-recalled">{mine ? t('chat.recalledMine') : t('chat.recalled', { name: author })}</span>
        ) : editing ? (
          <EditBox
            message={m}
            onDone={() => setEditing(false)}
            onSave={async (body) => {
              const kept = (text: string) => body.includes(text)
              const ok = await run(() =>
                edit(m, {
                  body,
                  mentionIds: m.mentionIds.filter((id) => kept(`@${displayName(members, id, t)}`)),
                  mentionsAll: m.mentionsAll && MENTION_ALL_LABELS.some(kept),
                }),
              )
              if (ok) setEditing(false)
            }}
          />
        ) : (
          <>
            <MessageText body={m.body} tokens={mentionTokens(m, members, me.id, t)} />
            {m.editedAt && (
              <span className="msg-edited" title={fullTime(m.editedAt, i18n.language)}>
                {t('chat.edited')}
              </span>
            )}
          </>
        )}
      </Bubble>
      <Dialog
        open={confirmRecall}
        title={t('chat.recallTitle')}
        onClose={() => setConfirmRecall(false)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setConfirmRecall(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={busy}
              onClick={async () => {
                if (await run(() => recall(m))) setConfirmRecall(false)
              }}
            >
              {t('chat.recallConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{m.threadRootId === null && m.replyCount > 0 ? t('chat.recallBodyThread') : t('chat.recallBody')}</p>
        <ErrorNotice error={error} />
      </Dialog>
    </>
  )
}

function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [onClose])
  return (
    <div
      ref={ref}
      className="emoji-picker"
      role="group"
      aria-label={t('chat.react')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      {REACTION_EMOJI.map((emoji) => (
        <button key={emoji} type="button" onClick={() => onPick(emoji)} aria-label={emoji}>
          {emoji}
        </button>
      ))}
    </div>
  )
}

function EditBox({
  message,
  onSave,
  onDone,
}: {
  message: Message
  onSave: (body: string) => Promise<void>
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(message.body)
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const body = text.trim()

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [text])

  useEffect(() => {
    const el = ref.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])

  const save = async () => {
    if (!body || body.length > 4000) return
    if (body === message.body) return onDone()
    setSaving(true)
    await onSave(body)
    setSaving(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onDone()
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      void save()
    }
  }

  return (
    <span className="msg-edit">
      <label className="visually-hidden" htmlFor={`edit-${message.id}`}>
        {t('chat.edit')}
      </label>
      <textarea id={`edit-${message.id}`} ref={ref} rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
      <span className="msg-edit-actions">
        <span className="msg-edit-hint">{t('chat.editHint')}</span>
        <Button variant="quiet" size="small" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button size="small" busy={saving} disabled={!body || body.length > 4000} onClick={() => void save()}>
          {t('chat.save')}
        </Button>
      </span>
    </span>
  )
}
