import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { type Conversation, type Message, type ReplyPreview, type SystemEvent } from '../api/types'
import { usePeople } from '../api/users'
import { CallRecordCard } from '../calls/CallRecordCard'
import { Avatar } from '../ui/Avatar'
import { AttachmentList } from './Attachments'
import { flashMessage } from './flash'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ReplyIcon } from '../ui/icons'
import { editedTime, fullTime, MENTION_ALL_LABELS, mentionTokens, time, type Token } from './messageFormat'
import { useMessageStore } from './messageStore'
import { avatarOf, displayName, type MemberMap } from './names'
import { MessageActions } from './MessageActions'
import { PersonCard } from './PersonCard'
import { ReceiptLine } from './ReadByDialog'
import { StickerMessage } from './StickerMessage'
import { stickerLabel } from './stickerText'
import type { Receipt } from './readReceipts'
import { mentionsMe } from './realtime'
import { ReactionTags } from './ReactionTags'
import { EmojiText } from './EmojiImg'
import { edit, toggleReaction } from './sync'
import { DeleteMessageDialog } from './DeleteMessageDialog'
import { useLongPress } from './useLongPress'
import { MOBILE, useMediaQuery } from './useMediaQuery'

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
  /** 贴纸消息（也是 bare，引用和「转发自」照样显示在贴纸上面） */
  sticker?: boolean
  mentioned?: boolean
  active?: boolean
  onTap?: () => void
  /** 点别人的头像和名字（自己的不传） */
  onProfile?: () => void
  /** 挂在气泡正文上的事件（手机上的长按） */
  bodyProps?: HTMLAttributes<HTMLDivElement>
}

/** 一条消息的外观。内容按纯文本显示（React 会转义），不解析 HTML */
export function Bubble(props: BubbleProps) {
  const { id, mine, grouped, author, authorId, authorAvatar, createdAt, lang, children } = props
  const { quote, below, tools, dim, bare, sticker, mentioned, active, onTap, onProfile, bodyProps } = props
  const classes = ['msg', mine && 'is-mine', grouped && 'is-grouped', dim && 'is-pending', bare && 'is-bare', sticker && 'is-sticker',
    mentioned && 'is-mentioned', active && 'is-active']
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
          <div className="msg-body" onClick={onTap} {...bodyProps}>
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
  const sticker = local ? local.sticker : preview?.sticker
  const body = sticker ? stickerLabel(sticker, t) : (local?.body ?? preview?.body ?? '')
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
      <span className={`quote-body${deleted ? ' is-deleted' : ''}`}>
        {!deleted && sticker && <img className="quote-sticker" src={sticker.url} alt="" />}
        {deleted ? t('chat.quoteDeleted') : <EmojiText text={body} />}
      </span>
    </button>
  )
}

/** 转发来的消息上面一行小字「转发自 某某」。原来的发送人不在当前的名单里（聊天里转发别的团队的消息）时按 id 去问一次名字 */
function ForwardedFrom({ senderId, members, meId }: { senderId: string; members: MemberMap; meId: string }) {
  const { t } = useTranslation()
  const known = members.has(senderId) || senderId === meId
  const lookup = usePeople(known || members.loaded === false ? [] : [senderId])
  const name =
    senderId === meId
      ? t('chat.youShort')
      : known
        ? displayName(members, senderId, t)
        : (lookup.data?.find((p) => p.id === senderId)?.displayName ?? t('chat.formerMember'))
  return <span className="msg-forwarded">{t('chat.forwardedFrom', { name })}</span>
}

/** 把正文里 @ 我的地方标出来（只有被 @ 的人看得到，见 mentionTokens）；表情换成图片，所有设备一样 */
export function MessageText({ body, tokens }: { body: string; tokens: Token[] }) {
  if (tokens.length === 0) return <EmojiText text={body} />
  const sorted = [...tokens].sort((a, b) => b.text.length - a.text.length)
  const parts: ReactNode[] = []
  let i = 0
  let plain = ''
  while (i < body.length) {
    const hit = body[i] === '@' ? sorted.find((tk) => body.startsWith(tk.text, i)) : undefined
    if (hit) {
      if (plain) parts.push(<EmojiText key={`t${i}`} text={plain} />)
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
  if (plain) parts.push(<EmojiText key="end" text={plain} />)
  return <>{parts}</>
}

/**
 * 系统消息那一行字；不认识的 type（以后加的）返回 null。who 是操作的人（发送人），target 是被操作的人（userId，没有时同 who），
 * people 是被拉进群的人的名字，已经连好
 */
function systemText(event: SystemEvent, who: string, target: string, people: string, t: ReturnType<typeof useTranslation>['t']): string | null {
  switch (event.type) {
    case 'group_members_added':
      return t('chat.addedToGroup', { name: who, people })
    case 'group_member_left':
      return t('chat.leftGroup', { name: who })
    case 'group_member_removed':
      return t('chat.removedFromGroup', { name: who, target })
    case 'group_owner_changed':
      return t('chat.groupOwnerChanged', { name: who, target })
    case 'group_admin_added':
      return t('chat.groupAdminAdded', { name: who, target })
    case 'group_admin_removed':
      return t('chat.groupAdminRemoved', { name: who, target })
    case 'group_locked':
      return t('chat.groupLocked', { name: who })
    case 'group_unlocked':
      return t('chat.groupUnlocked', { name: who })
    case 'renamed':
      return event.name ? t('chat.renamedGroup', { name: who, groupName: event.name }) : t('chat.clearedGroupName', { name: who })
    case 'channel_renamed':
      return t('chat.renamedChannel', { name: who, channelName: event.name ?? '' })
    case 'topic_changed':
      return t('chat.changedTopic', { name: who })
    case 'post_policy_changed':
      return event.postPolicy === 'leaders' ? t('chat.announcementOn', { name: who }) : t('chat.announcementOff', { name: who })
    case 'member_joined':
      return t('chat.joinedTeam', { name: target })
    case 'member_left':
      return t('chat.leftTeam', { name: target })
    case 'message_pinned':
      return t('chat.pinnedMessage', { name: who })
    case 'message_unpinned':
      return t('chat.unpinnedMessage', { name: who })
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
  // 被操作的人（团队进出、被移出群、成了群主等）是 userId，操作的人是 senderId
  const targetId = 'userId' in event ? event.userId : m.senderId
  // 团队进出的提示发送人就是那个人，不用再查一个
  const actorId = event.type === 'member_joined' || event.type === 'member_left' ? targetId : m.senderId
  // 小群里被拉进来的人（可能好几个），名字也要显示
  const addedIds = event.type === 'group_members_added' ? event.userIds : []
  // 离开团队、退群的人已经不在成员列表里：按 id 去问一次名字。名单还在加载时先不问，也先不显示（不然每行都闪一下「已离开的成员」）
  const ready = members.loaded !== false
  const unknown = [...new Set([actorId, targetId, ...addedIds])].filter((id) => id !== meId && !members.has(id))
  const lookup = usePeople(!ready ? [] : unknown)
  const nameOf = (id: string) =>
    id === meId
      ? t('chat.youShort')
      : members.has(id)
        ? displayName(members, id, t)
        : (lookup.data?.find((p) => p.id === id)?.displayName ?? t('chat.formerMember'))
  const people = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(addedIds.map(nameOf))
  const line = systemText(event, nameOf(actorId), nameOf(targetId), people, t)
  const waiting = unknown.length > 0 && (!ready || lookup.isLoading)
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
  /** 这条消息下面要画的已读回执（MessageList 算好的） */
  receipt?: Receipt
}

export function MessageItem({
  message: m,
  grouped,
  members,
  active,
  onActivate,
  conversationType = 'dm',
  canReply = true,
  receipt,
}: ItemProps) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const mine = m.senderId === me.id
  const deleted = m.deletedAt !== null
  const [editing, setEditing] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  // 资料卡：第一次点开才挂上，之后一直留着（关闭时焦点要回到这个名字上）
  const [card, setCard] = useState<'never' | 'open' | 'closed'>('never')
  const [error, setError] = useState<unknown>(null)
  const author = displayName(members, m.senderId, t)
  // 手机宽度：没有鼠标悬停，长按消息弹底部面板
  const phone = useMediaQuery(MOBILE)
  const press = useLongPress(() => setSheet(true), phone && !editing && !deleted)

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

  const tools = editing ? null : (
    <MessageActions
      message={m}
      meId={me.id}
      mine={mine}
      canReply={canReply}
      phone={phone}
      sheetOpen={sheet}
      onSheetClose={() => setSheet(false)}
      onReact={react}
      onEdit={() => setEditing(true)}
      onDelete={() => setConfirmDelete(true)}
    />
  )

  const below = (
    <>
      {m.reactions.length > 0 && (
        <ReactionTags message={m} members={members} meId={me.id} busy={busy} onReact={react} />
      )}
      {error ? <ErrorNotice error={error} /> : null}
      {receipt && <ReceiptLine receipt={receipt} members={members} />}
    </>
  )

  return (
    <>
      <Bubble
        id={m.id}
        quote={
          <>
            {m.forwardedFrom && <ForwardedFrom senderId={m.forwardedFrom.senderId} members={members} meId={me.id} />}
            {m.replyToId && (
              <Quote conversationId={m.conversationId} replyToId={m.replyToId} preview={m.replyTo} members={members} />
            )}
          </>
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
        bare={!editing && m.body === '' && ((!m.replyToId && !m.forwardedFrom && (m.attachments?.length ?? 0) > 0) || !!m.sticker)}
        sticker={!!m.sticker}
        active={active}
        onTap={phone ? undefined : () => onActivate(active ? null : m.id)}
        bodyProps={phone ? press : undefined}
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
            {m.sticker && <StickerMessage sticker={m.sticker} />}
            {m.body !== '' && <MessageText body={m.body} tokens={mentionTokens(m, members, me.id, t)} />}
            {/* 悬停看编辑时间；手机没有悬停，长按的面板顶部也写着 */}
            {m.editedAt && (
              <time
                className="msg-edited"
                dateTime={m.editedAt}
                title={t('chat.editedAt', { time: editedTime(m.editedAt, i18n.language) })}
                aria-label={t('chat.editedAt', { time: editedTime(m.editedAt, i18n.language) })}
              >
                {t('chat.edited')}
              </time>
            )}
            <AttachmentList attachments={m.attachments ?? []} />
          </>
        )}
      </Bubble>
      {card !== 'never' && <PersonCard userId={m.senderId} open={card === 'open'} onClose={() => setCard('closed')} />}
      <DeleteMessageDialog message={m} mine={mine} open={confirmDelete} onClose={() => setConfirmDelete(false)} />
    </>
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
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
    // 编辑最下面那条时，编辑框比原来的气泡高，下半截（保存、取消）会藏在输入框后面：把整个编辑框滚进来。
    // 只让输入框获得焦点时浏览器只滚到输入框露出来为止，按钮还是看不到
    el.closest('.msg-edit')?.scrollIntoView?.({ block: 'nearest' })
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
