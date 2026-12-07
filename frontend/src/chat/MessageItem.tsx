import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { REACTION_EMOJI, type Conversation, type Message, type ReplyPreview, type SystemEvent } from '../api/types'
import { usePeople } from '../api/users'
import { CallRecordCard } from '../calls/CallRecordCard'
import { Avatar } from '../ui/Avatar'
import { AttachmentList } from './Attachments'
import { flashMessage } from './flash'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PencilIcon, ReplyIcon, SmileIcon, TrashIcon } from '../ui/icons'
import { fullTime, MENTION_ALL_LABELS, mentionTokens, time, type Token } from './messageFormat'
import { useMessageStore } from './messageStore'
import { avatarOf, displayName, type MemberMap } from './names'
import { PersonCard } from './PersonCard'
import { mentionsMe } from './realtime'
import { startReply } from './replyDraft'
import { edit, recall, toggleReaction } from './sync'

interface BubbleProps {
  /** 有 id 的才能被引用跳转过来 */
  id?: string
  mine: boolean
  grouped: boolean
  author: string
  authorId: string
  /** 发送人的头像照片地址 */
  authorAvatar?: string | null
  createdAt: string
  lang: string
  children: ReactNode
  /** 气泡里正文上面：回复的引用 */
  quote?: ReactNode
  /** 气泡下面：表情、发送状态 */
  below?: ReactNode
  /** 鼠标移上去出现的操作 */
  tools?: ReactNode
  dim?: boolean
  /** 只有附件、没有文字：不画气泡底色，图片直接露出来 */
  bare?: boolean
  mentioned?: boolean
  active?: boolean
  onTap?: () => void
  /** 点别人的头像和名字（自己的不传） */
  onProfile?: () => void
}

/** 一条消息的外观。内容按纯文本显示（React 会转义），不解析 HTML */
export function Bubble(props: BubbleProps) {
  const { id, mine, grouped, author, authorId, authorAvatar, createdAt, lang, children } = props
  const { quote, below, tools, dim, bare, mentioned, active, onTap, onProfile } = props
  const classes = ['msg', mine && 'is-mine', grouped && 'is-grouped', dim && 'is-pending', bare && 'is-bare', mentioned && 'is-mentioned', active && 'is-active']
  return (
    <div className={classes.filter(Boolean).join(' ')} id={id ? `msg-${id}` : undefined}>
      {!mine && (
        <div className="msg-avatar">
          {!grouped &&
            (onProfile ? (
              // 键盘和读屏用旁边名字上的按钮，头像这个只给鼠标多一个点的地方
              <button type="button" className="profile-link" tabIndex={-1} aria-hidden="true" onClick={onProfile}>
                <Avatar name={author} seed={authorId} size={36} src={authorAvatar} />
              </button>
            ) : (
              <Avatar name={author} seed={authorId} size={36} src={authorAvatar} />
            ))}
        </div>
      )}
      <div className="msg-main">
        {!grouped && (
          <div className="msg-meta">
            {!mine && (
              <span className="msg-author name-clip" title={author}>
                {onProfile ? (
                  <button type="button" className="profile-link" onClick={onProfile}>
                    {author}
                  </button>
                ) : (
                  author
                )}
              </span>
            )}
            <time dateTime={createdAt} title={fullTime(createdAt, lang)}>
              {time(createdAt, lang)}
            </time>
          </div>
        )}
        <div className="msg-bubble-wrap">
          {/* 手机上没有鼠标悬停：点一下气泡显示操作 */}
          <div className="msg-body" onClick={onTap}>
            {mine ? <span className="visually-hidden">{author}: </span> : null}
            {quote}
            {children}
          </div>
          {tools}
        </div>
        {below}
      </div>
    </div>
  )
}

/** 回复里引用的原消息。优先用本地的最新版本（原消息被编辑、撤回后马上跟着变），没有再用服务器给的预览 */
export function Quote({ conversationId, replyToId, preview, members }: {
  conversationId: string
  replyToId: string
  preview: ReplyPreview | null
  members: MemberMap
}) {
  const { t } = useTranslation()
  const local = useMessageStore((s) => s.byConversation[conversationId]?.messages.find((m) => m.id === replyToId))
  const senderId = local?.senderId ?? preview?.senderId
  const deleted = local ? local.deletedAt !== null : (preview?.deleted ?? true)
  const body = local?.body ?? preview?.body ?? ''
  const jump = (e: MouseEvent) => {
    e.stopPropagation()
    const target = document.getElementById(`msg-${replyToId}`)
    if (!target) return
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    flashMessage(target)
  }
  const quoteOf = t('chat.quoteOf', { name: senderId ? displayName(members, senderId, t) : '' })
  return (
    <button type="button" className="quote" onClick={jump} title={t('chat.jumpToOriginal')}>
      <span className="quote-author">
        <ReplyIcon width={13} height={13} aria-hidden="true" />
        <span className="name-clip" title={quoteOf}>
          {quoteOf}
        </span>
      </span>
      <span className={`quote-body${deleted ? ' is-deleted' : ''}`}>{deleted ? t('chat.quoteDeleted') : body}</span>
    </button>
  )
}

/** 把正文里 @ 我的地方标出来（只有被 @ 的人看得到，见 mentionTokens） */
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

/** 系统消息那一行字；不认识的 type（以后加的）返回 null */
function systemText(event: SystemEvent, who: string, t: ReturnType<typeof useTranslation>['t']): string | null {
  switch (event.type) {
    case 'renamed':
      return event.name ? t('chat.renamedGroup', { name: who, groupName: event.name }) : t('chat.clearedGroupName', { name: who })
    case 'channel_renamed':
      return t('chat.renamedChannel', { name: who, channelName: event.name ?? '' })
    case 'topic_changed':
      return t('chat.changedTopic', { name: who })
    case 'post_policy_changed':
      return event.postPolicy === 'leaders' ? t('chat.announcementOn', { name: who }) : t('chat.announcementOff', { name: who })
    case 'member_joined':
      return t('chat.joinedTeam', { name: who })
    case 'member_left':
      return t('chat.leftTeam', { name: who })
    default:
      return null
  }
}

function SystemLine({ message: m, event, members, meId }: {
  message: Message
  event: SystemEvent
  members: MemberMap
  meId: string
}) {
  const { t, i18n } = useTranslation()
  // 成员进出时说的是那个人（userId），别的是操作的人（senderId）
  const personId = 'userId' in event ? event.userId : m.senderId
  // 离开团队的人已经不在成员列表里：按 id 去问一次名字。名单还在加载时先不问，也先不显示（不然每行都闪一下「已离开的成员」）
  const ready = members.loaded !== false
  const known = members.has(personId)
  const lookup = usePeople(!ready || known || personId === meId ? [] : [personId])
  const looked = lookup.data?.find((p) => p.id === personId)
  const who =
    personId === meId
      ? t('chat.youShort')
      : known
        ? displayName(members, personId, t)
        : (looked?.displayName ?? t('chat.formerMember'))
  const line = systemText(event, who, t)
  const waiting = personId !== meId && !known && (!ready || lookup.isLoading)
  if (!line || waiting) return null
  return (
    <div className="msg-system" id={`msg-${m.id}`}>
      <span className="msg-recalled">{line}</span>
      <time dateTime={m.createdAt} title={fullTime(m.createdAt, i18n.language)}>
        {time(m.createdAt, i18n.language)}
      </time>
    </div>
  )
}

interface ItemProps {
  message: Message
  grouped: boolean
  members: MemberMap
  active: boolean
  onActivate: (id: string | null) => void
  /** 通话记录的字按会话类型不同（私聊里「对方已拒绝」） */
  conversationType?: Conversation['type']
  /** 公告模式下的成员不能发消息，也就不给「回复」（回复了也发不出去） */
  canReply?: boolean
}

export function MessageItem({
  message: m,
  grouped,
  members,
  active,
  onActivate,
  conversationType = 'dm',
  canReply = true,
}: ItemProps) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const mine = m.senderId === me.id
  const deleted = m.deletedAt !== null
  const [editing, setEditing] = useState(false)
  const [picker, setPicker] = useState(false)
  const [confirmRecall, setConfirmRecall] = useState(false)
  const [busy, setBusy] = useState(false)
  // 资料卡：第一次点开才挂上，之后一直留着（关闭时焦点要回到这个名字上）
  const [card, setCard] = useState<'never' | 'open' | 'closed'>('never')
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

  // 系统消息（改群名、改频道、成员进出）：和撤回一样是居中一行灰字，没有操作菜单、回复和表情
  if (m.systemEvent) return <SystemLine message={m} event={m.systemEvent} members={members} meId={me.id} />

  // 撤回的消息不再是气泡：居中一行灰字，和普通消息、回复里的引用一眼分得开（参照微信、Teams）
  if (deleted) {
    return (
      <div className="msg-system" id={`msg-${m.id}`}>
        <span className="msg-recalled">{mine ? t('chat.recalledMine') : t('chat.recalled', { name: author })}</span>
        <time dateTime={m.createdAt} title={fullTime(m.createdAt, i18n.language)}>
          {time(m.createdAt, i18n.language)}
        </time>
      </div>
    )
  }

  // 通话记录：居中的一张小卡片，点了回拨。不能回复、编辑、加表情
  if (m.call) {
    return (
      <div className="msg-system msg-call" id={`msg-${m.id}`}>
        <CallRecordCard call={m.call} conversationId={m.conversationId} conversationType={conversationType} meId={me.id} />
        <time dateTime={m.createdAt} title={fullTime(m.createdAt, i18n.language)}>
          {time(m.createdAt, i18n.language)}
        </time>
      </div>
    )
  }

  const tools =
    editing ? null : (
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
        {canReply && (
          <button type="button" className="msg-tool" aria-label={t('chat.reply')} title={t('chat.reply')} onClick={() => startReply(m)}>
            <ReplyIcon width={16} height={16} />
          </button>
        )}
        {/* 只有附件、没有文字的消息没什么可编辑的 */}
        {mine && m.body !== '' && (
          <button type="button" className="msg-tool" aria-label={t('chat.edit')} title={t('chat.edit')} onClick={() => setEditing(true)}>
            <PencilIcon width={16} height={16} />
          </button>
        )}
        {mine && (
          <button
            type="button"
            className="msg-tool is-danger"
            aria-label={t('chat.recall')}
            title={t('chat.recall')}
            onClick={() => setConfirmRecall(true)}
          >
            <TrashIcon width={16} height={16} />
          </button>
        )}
      </div>
    )

  const below = (
    <>
      {m.reactions.length > 0 && (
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
      {error ? <ErrorNotice error={error} /> : null}
    </>
  )

  return (
    <>
      <Bubble
        id={m.id}
        quote={
          m.replyToId ? (
            <Quote conversationId={m.conversationId} replyToId={m.replyToId} preview={m.replyTo} members={members} />
          ) : null
        }
        mine={mine}
        grouped={grouped}
        author={author}
        authorId={m.senderId}
        authorAvatar={avatarOf(members, m.senderId)}
        createdAt={m.createdAt}
        lang={i18n.language}
        tools={tools}
        below={below}
        mentioned={mentionsMe(m, me.id)}
        bare={!editing && m.body === '' && !m.replyToId && (m.attachments?.length ?? 0) > 0}
        active={active}
        onTap={() => onActivate(active ? null : m.id)}
        onProfile={mine ? undefined : () => setCard('open')}
      >
        {editing ? (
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
            {m.body !== '' && <MessageText body={m.body} tokens={mentionTokens(m, members, me.id, t)} />}
            {m.editedAt && (
              <span className="msg-edited" title={fullTime(m.editedAt, i18n.language)}>
                {t('chat.edited')}
              </span>
            )}
            <AttachmentList attachments={m.attachments ?? []} />
          </>
        )}
      </Bubble>
      {card !== 'never' && <PersonCard userId={m.senderId} open={card === 'open'} onClose={() => setCard('closed')} />}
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
        <p className="dialog-text">{t('chat.recallBody')}</p>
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
