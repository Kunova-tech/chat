import { memo, useCallback, useEffect, useRef, useState, type HTMLAttributes, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { usePresenceOf } from '../api/conversations'
import { type Conversation, type Message, type ReplyPreview, type SystemEvent } from '../api/types'
import { usePeople } from '../api/users'
import { CallRecordCard } from '../calls/CallRecordCard'
import { Avatar } from '../ui/Avatar'
import { AttachmentList } from './Attachments'
import { FileQuoteCard } from './FileQuoteCard'
import { WorkCardView } from '../work/WorkCardView'
import { captionBelow } from './imageGallery'
import { IMAGE_MARK, plainText } from './inlineImages'
import { centerInList, flashMessage } from './flash'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CheckIcon, PencilIcon, ReplyIcon } from '../ui/icons'
import { EditHistoryDialog } from './EditHistoryDialog'
import { startEdit, useEditDraft } from './editDraft'
import { startReply } from './replyDraft'
import { editedTime, fullTime, mentionTokens, time, tokenAt, type Token } from './messageFormat'
import { useMessageStore } from './messageStore'
import { avatarOf, displayName, type MemberMap } from './names'
import { MessageActions } from './MessageActions'
import { PersonCard } from './PersonCard'
import { MessageStamp } from './MessageStamp'
import { ReceiptLine } from './ReadByDialog'
import { stampPlace, type StampPlace } from './stampPlace'
import { StickerMessage } from './StickerMessage'
import { stickerLabel } from './stickerText'
import { attachmentLabel, quoteThumbUrl } from './quoteMedia'
import { rememberReaction } from './quickEmoji'
import type { Receipt } from './readReceipts'
import { mentionsMe } from './realtime'
import { presenceDotClass } from './presence'
import { ReactionTags } from './ReactionTags'
import { EmojiText } from './EmojiImg'
import { splitLinks } from './links'
import { toggleReaction } from './sync'
import { DeleteMessageDialog } from './DeleteMessageDialog'
import { useLongPress } from './useLongPress'
import { TAP_OWNERS, useBubbleTap } from './useBubbleTap'
import { startSelecting, useMessageSelection } from './messageSelection'
import { mediaMatches, MOBILE, useMediaQuery } from './useMediaQuery'
import { fromMouse, onlyPutsAway, pressedElsewhere, usingPointer, within } from '../lib/pointer'
import { departmentLabel } from '../profile/details'
import { FileNoticeCard } from './FileNoticeCard'
import { MeetingCard } from './MeetingCard'
import { LinkCard } from './LinkCard'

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
  /** 气泡旁边（外侧）的一个按钮，比如「置顶」页里鼠标移上去出现的「跳到这条消息」 */
  aside?: ReactNode
  dim?: boolean
  /** 只有附件、没有文字：不画气泡底色，图片直接露出来 */
  bare?: boolean
  /** 贴纸消息（也是 bare，引用和「转发自」照样显示在贴纸上面） */
  sticker?: boolean
  /** 带链接卡片：气泡定宽、边距变小，卡片在文字上面 */
  card?: boolean
  mentioned?: boolean
  /** 正在底部输入框里编辑这条 */
  editing?: boolean
  active?: boolean
  /** 鼠标在气泡上（刚离开的一小会儿也算）：工具栏亮着 */
  hovered?: boolean
  /** 点一下气泡 */
  onTap?: (e: MouseEvent<HTMLElement>) => void
  /** 点别人的头像和名字（自己的不传） */
  onProfile?: () => void
  /** 发消息的人的部门（已经换成界面语言的名字），名字旁边一个小标签；没填不显示 */
  department?: string
  /** 挂在气泡正文上的事件（手机上的长按） */
  bodyProps?: HTMLAttributes<HTMLDivElement>
  highlighted?: boolean
  /** 挂在整行上的事件（手机上长按空白处进入多选、多选时点一行选上） */
  rowProps?: HTMLAttributes<HTMLDivElement>
  /** 挂在气泡（连同它的工具栏）上的事件：鼠标碰到气泡才出工具栏 */
  wrapProps?: HTMLAttributes<HTMLDivElement>
  /** 多选时：左边画一个圆圈，选上了打勾；不在多选是 undefined */
  selected?: boolean
  /** 手机上：时间放进气泡里的哪个位置，名字那一行只写名字。电脑上不传，时间跟在名字后面 */
  stamp?: StampPlace
  /** 时间已经画在正文里了（链接卡片下面的文字），气泡不再画 */
  stampInside?: boolean
  /** 不写发送人的名字（手机上的私聊：顶栏就是对方），读屏照样念 */
  nameless?: boolean
}

/** 别人头像右下角的在线小圆点（像 Teams）：绿是在线，黄是离开，灰是离线，跟着 presence.changed 实时变 */
function PresenceDot({ userId }: { userId: string }) {
  const status = usePresenceOf(userId)
  return <span className={presenceDotClass(status)} aria-hidden="true" />
}

/** 一条消息的外观。内容按纯文本显示（React 会转义），不解析 HTML */
export function Bubble(props: BubbleProps) {
  const { id, mine, grouped, author, authorId, authorAvatar, createdAt, lang, children } = props
  const { quote, below, tools, dim, bare, sticker, card, mentioned, editing, active, onTap, onProfile, bodyProps, department, highlighted } = props
  const { rowProps, wrapProps, hovered, selected, aside, stamp, stampInside, nameless } = props
  const selecting = selected !== undefined
  const classes = ['msg', mine && 'is-mine', highlighted && 'is-highlighted', grouped && 'is-grouped',
    dim && 'is-pending', bare && 'is-bare', sticker && 'is-sticker', card && 'has-card',
    mentioned && 'is-mentioned', editing && 'is-editing', active && 'is-active', hovered && 'is-hovered',
    selecting && 'is-selectable', selected && 'is-selected', stamp && 'is-stamped']
  return (
    <div className={classes.filter(Boolean).join(' ')} id={id ? `msg-${id}` : undefined} {...rowProps}>
      {selecting && (
        <span className="msg-check" aria-hidden="true">
          {selected && <CheckIcon width={14} height={14} />}
        </span>
      )}
      {!mine && (
        <div className="msg-avatar">
          {!grouped && (
            <span className="msg-avatar-box">
              {onProfile ? (
                // 键盘和读屏用旁边名字上的按钮，头像这个只给鼠标多一个点的地方
                <button type="button" className="profile-link" tabIndex={-1} aria-hidden="true" onClick={onProfile}>
                  <Avatar name={author} seed={authorId} size={36} src={authorAvatar} />
                </button>
              ) : (
                <Avatar name={author} seed={authorId} size={36} src={authorAvatar} />
              )}
              <PresenceDot userId={authorId} />
            </span>
          )}
        </div>
      )}
      <div className="msg-main">
        {/* 手机上时间在气泡里：这一行只剩别人的名字，自己的、私聊里的整行不要 */}
        {!grouped && (!stamp || (!mine && !nameless)) && (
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
            {!mine && !stamp && department && <span className="msg-dept">{department}</span>}
            {!stamp && (
              <time dateTime={createdAt} title={fullTime(createdAt, lang)}>
                {time(createdAt, lang)}
              </time>
            )}
          </div>
        )}
        <div className="msg-bubble-wrap" {...wrapProps}>
          {/* 手机上往右滑回复：气泡左边慢慢出现的回复箭头（进度在 .msg 的 --swipe-p 上） */}
          {bodyProps && (
            <span className="msg-swipe-hint" aria-hidden="true">
              <ReplyIcon width={18} height={18} />
            </span>
          )}
          <div className="msg-body" onClick={onTap} {...bodyProps}>
            {mine || nameless ? <span className="visually-hidden">{author}: </span> : null}
            {quote}
            {children}
            {stamp && !stampInside && <MessageStamp at={createdAt} lang={lang} place={stamp} />}
          </div>
          {aside}
          {tools}
        </div>
        {below}
      </div>
    </div>
  )
}

/**
 * 右键时留给浏览器（桌面版是外壳）自己的菜单：链接（复制链接）、视频和音频、输入框，还有选着字（复制）。
 * 点在图片上的不管哪里选着字，要的都是这张图的「复制图片」「下载」；文件卡片虽然是链接，要的也是「下载」「存到我的文件」
 */
function nativeContextMenu(e: MouseEvent) {
  const target = e.target as Element
  if (target.closest('.attachment-file[data-attachment-id]')) return false
  if (target.closest('a[href], input, textarea, video, audio, [contenteditable="true"]')) return true
  if (target.closest('[data-attachment-id]')) return false
  return (window.getSelection()?.toString().trim() ?? '') !== ''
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
  const attachment = local ? local.attachments?.[0] : preview?.attachment
  const text = sticker ? stickerLabel(sticker, t) : plainText(local?.body ?? preview?.body ?? '')
  const body = text.trim() === '' && attachment ? attachmentLabel(attachment, t) : text
  const thumb = sticker ? null : quoteThumbUrl(attachment)
  const jump = (e: MouseEvent) => {
    e.stopPropagation()
    const target = document.getElementById(`msg-${replyToId}`)
    if (!target) return
    centerInList(target, true)
    flashMessage(target)
  }
  const quoteOf = t('chat.quoteOf', { name: senderId ? displayName(members, senderId, t) : '' })
  return (
    <button type="button" className="quote" onClick={jump} title={t('chat.jumpToOriginal')}>
      <span className="quote-text">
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
      </span>
      {!deleted && thumb && <img className="quote-thumb" src={thumb} alt="" loading="lazy" decoding="async" />}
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

/** 正文里的网址变成能点的链接，在新窗口打开（桌面版交给系统浏览器）；其余文字照常换表情图片 */
function LinkedText({ text }: { text: string }) {
  const parts = splitLinks(text)
  if (parts.length === 1 && typeof parts[0] === 'string') return <EmojiText text={text} />
  return parts.map((p, i) =>
    typeof p === 'string' ? (
      <EmojiText key={i} text={p} />
    ) : (
      // 点链接不要同时触发气泡的点按（手机上会弹出操作）
      <a key={i} className="msg-link" href={p.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
        {p.url}
      </a>
    ),
  )
}

/** 把正文里 @ 我的地方标出来（只有被 @ 的人看得到，见 mentionTokens）；网址能点；表情换成图片，所有设备一样 */
export function MessageText({ body, tokens }: { body: string; tokens: Token[] }) {
  if (tokens.length === 0) return <LinkedText text={body} />
  const sorted = [...tokens].sort((a, b) => b.text.length - a.text.length)
  const parts: ReactNode[] = []
  let i = 0
  let plain = ''
  while (i < body.length) {
    const hit = body[i] === '@' ? sorted.find((tk) => tokenAt(body, i, tk)) : undefined
    if (hit) {
      if (plain) parts.push(<LinkedText key={`t${i}`} text={plain} />)
      plain = ''
      parts.push(
        <span key={i} className={`mention${hit.me ? ' is-me' : ''}`}>
          {body.slice(i, i + hit.text.length)}
        </span>,
      )
      i += hit.text.length
    } else {
      plain += body[i]
      i++
    }
  }
  if (plain) parts.push(<LinkedText key="end" text={plain} />)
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
    case 'topic_renamed':
      return t('topics.renamedLine', { name: who, topicName: event.name ?? '' })
    case 'topic_closed':
      return t('topics.closedLine', { name: who })
    case 'topic_reopened':
      return t('topics.reopenedLine', { name: who })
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
  /** 一直标着（从「动态」点开的那条） */
  highlighted?: boolean
  /** 这条消息下面要画的已读回执（MessageList 算好的） */
  receipt?: Receipt
  /** 气泡旁边的按钮（「置顶」页的「跳到这条消息」） */
  aside?: ReactNode
}

/** 回执每次都是 MessageList 新算出来的对象：按内容比，没变就算同一个 */
function sameReceipt(a: Receipt | undefined, b: Receipt | undefined) {
  if (a === b) return true
  if (!a || !b) return false
  return a.messageId === b.messageId && a.kind === b.kind && a.total === b.total &&
    a.readers.join() === b.readers.join() && a.unreaders.join() === b.unreaders.join()
}

/** 鼠标离开气泡后工具栏还留多久（毫秒）：短气泡的工具栏比气泡宽，斜着移过去会先滑出气泡，马上收掉就点不到 */
const HOVER_LINGER = 400

/**
 * 鼠标在气泡上停住多久工具栏才出来（毫秒）。只是路过的不出：工具栏压着上面那条的下边，
 * 从下往上去点上面那条的链接时，一路过就冒出来的话，点中的是它（把表情放到了下面这条上）
 */
const HOVER_REST = 90

/** 正亮着工具栏的那条怎么收掉：鼠标碰到另一条时先收它，不会同时亮两条 */
let hideCurrent: (() => void) | null = null

/** 手指、触控笔在手机和平板上不算「移上来」：点了才弹操作层、亮工具栏。平板接了鼠标、触控板，电脑上的触控笔都算 */
const cannotHover = (e: { pointerType: string }) =>
  e.pointerType === 'touch' || (e.pointerType === 'pen' && mediaMatches('(hover: none)'))

/**
 * 鼠标在不在气泡上。停住一下才算在；离开后等一小会儿才算真的离开，其间回来（比如移到了工具栏上）就接着算在。
 * over 挂在气泡的 pointerover 和 pointermove 上，leave 挂在 pointerleave 上
 */
function useLingeringHover() {
  const [hovered, setHovered] = useState(false)
  const shown = useRef(false)
  const resting = useRef<number | undefined>(undefined)
  const timer = useRef<number | undefined>(undefined)
  const wrap = useRef<Element | null>(null)
  const stay = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }, [])
  const hide = useCallback(function hideSelf() {
    stay()
    window.clearTimeout(resting.current)
    if (hideCurrent === hideSelf) hideCurrent = null
    shown.current = false
    setHovered(false)
  }, [stay])
  const over = useCallback((e: PointerEvent<HTMLElement>) => {
    if (cannotHover(e) || !within(e.currentTarget, e.target)) return
    wrap.current = e.currentTarget
    stay()
    if (shown.current) return
    hideCurrent?.()
    window.clearTimeout(resting.current)
    resting.current = window.setTimeout(() => {
      hideCurrent?.()
      hideCurrent = hide
      shown.current = true
      setHovered(true)
    }, HOVER_REST)
  }, [hide, stay])
  const leave = useCallback(() => {
    window.clearTimeout(resting.current)
    // 已经在倒数就不重新数：鼠标在外面一路移过去，每碰到一样东西都会来一次
    if (shown.current) timer.current ??= window.setTimeout(hide, HOVER_LINGER)
  }, [hide])
  // 亮着的时候自己留意鼠标指着什么：菜单、弹窗在鼠标底下关掉时浏览器不会说「离开了气泡」，只等 pointerleave 会一直亮着
  useEffect(() => {
    if (!hovered) return
    const onOver = (e: globalThis.PointerEvent) => {
      if (cannotHover(e) || !wrap.current) return
      if (within(wrap.current, e.target)) stay()
      else leave()
    }
    document.addEventListener('pointerover', onOver)
    return () => document.removeEventListener('pointerover', onOver)
  }, [hovered, stay, leave])
  useEffect(
    () => () => {
      window.clearTimeout(timer.current)
      window.clearTimeout(resting.current)
      if (hideCurrent === hide) hideCurrent = null
    },
    [hide],
  )
  return { hovered, over, leave }
}

/**
 * 列表里的一条消息。来一条新消息、发一条、加个表情时 MessageList 会整个重画，
 * 没变的消息（同一个 message 对象、同样的 props）直接跳过，不然几千条时每次都要几百毫秒（docs/perf/baseline-2026-12-21.md）
 */
export const MessageItem = memo(MessageItemView, (prev, next) =>
  prev.message === next.message &&
  prev.grouped === next.grouped &&
  prev.members === next.members &&
  prev.active === next.active &&
  prev.onActivate === next.onActivate &&
  prev.conversationType === next.conversationType &&
  prev.canReply === next.canReply &&
  prev.highlighted === next.highlighted &&
  prev.aside === next.aside &&
  sameReceipt(prev.receipt, next.receipt))

function MessageItemView({
  message: m,
  grouped,
  members,
  active,
  onActivate,
  conversationType = 'dm',
  canReply = true,
  receipt,
  highlighted = false,
  aside,
}: ItemProps) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const mine = m.senderId === me.id
  const deleted = m.deletedAt !== null
  // 正在底部输入框里编辑这条：气泡加个框，下面写「正在编辑」
  const editing = useEditDraft((s) => s.byConversation[m.conversationId]?.id === m.id)
  const [history, setHistory] = useState<'never' | 'open' | 'closed'>('never')
  // 点了、长按的那块气泡（手机）：操作层照着它的位置摆，并在上面亮出一份一样的气泡；没打开是 null
  const [sheet, setSheet] = useState<{ anchor: HTMLElement; tapped: boolean; all?: boolean } | null>(null)
  // 双击的那块气泡（手机）：上面弹一条表情，没有菜单；没弹是 null
  const [bar, setBar] = useState<{ anchor: HTMLElement; tapY: number } | null>(null)
  const closeBar = useCallback(() => setBar(null), [])
  const { tap: tapBubble, onClickCapture: holdOpen, touch: bubbleTouch } = useBubbleTap((anchor, y) => {
    if (!selecting && !deleted) setBar({ anchor, tapY: y - anchor.getBoundingClientRect().top })
  })
  // 删除确认：第一次点「删除」才挂上（和编辑记录一样），不然每条消息都带一个藏着的 <dialog>
  const [confirmDelete, setConfirmDelete] = useState<'never' | 'open' | 'closed'>('never')
  // 电脑上右键这一行（气泡或旁边的空白）：在鼠标的位置弹出操作菜单；没弹是 null
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  // 右键（手机上长按）按在哪张图上：菜单里「复制图片」复制这张；按在别处是 null（复制第一张）
  const [pressedImage, setPressedImage] = useState<string | null>(null)
  const notePressedImage = (target: EventTarget) => {
    const id = target instanceof Element ? target.closest<HTMLElement>('[data-attachment-id]')?.dataset.attachmentId : undefined
    setPressedImage(id ?? null)
  }
  // 电脑上的悬停工具栏只给鼠标在上面、键盘聚焦在这一条里的那条挂上（见 MessageActions 的 toolbar）
  const { hovered, over: hoverOver, leave: hoverLeave } = useLingeringHover()
  const [focused, setFocused] = useState(false)
  const [busy, setBusy] = useState(false)
  // 资料卡：第一次点开才挂上，之后一直留着（关闭时焦点要回到这个名字上）
  const [card, setCard] = useState<'never' | 'open' | 'closed'>('never')
  const [error, setError] = useState<unknown>(null)
  const author = displayName(members, m.senderId, t)
  // 手机宽度：手指点一下、长按气泡弹操作层。不一定是手机：窗口拉窄、网页放大的电脑也是，
  // 所以鼠标的那一套（移上来出工具栏、右键出菜单）不看宽窄，看这次用的是不是鼠标
  const phone = useMediaQuery(MOBILE)
  // 多选（手机）：这个会话正在多选时，点一行就是选上 / 取消，长按气泡不再弹菜单、不能滑回复
  const selecting = useMessageSelection((s) => s.conversationId === m.conversationId)
  const selected = useMessageSelection((s) => s.conversationId === m.conversationId && s.ids.includes(m.id))
  const press = useLongPress((anchor) => setSheet({ anchor, tapped: false }), phone && !deleted && !selecting,
    canReply && !selecting ? () => startReply(m) : undefined)
  // 长按气泡旁边的空白处：进入多选，选上这一条（长按气泡本身还是操作菜单）
  const rowPress = useLongPress(() => startSelecting(m), phone && !deleted && !selecting)
  // 多选时手指按下过才算点：进入多选那次长按松手跟来的 click 不能马上又把这条取消掉
  const pressedSinceSelect = useRef(false)
  useEffect(() => {
    if (!selecting) pressedSinceSelect.current = false
  }, [selecting])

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
    // 放上去的才算用过，点已经放过的是去掉
    if (!m.reactions.some((r) => r.emoji === emoji && r.userIds.includes(me.id))) rememberReaction(emoji)
    void run(() => toggleReaction(m, emoji, me.id))
  }

  // 会议卡片：像一条组织者发的消息，气泡里是卡片
  if (m.systemEvent?.type === 'meeting_scheduled') {
    return (
      <Bubble
        id={m.id}
        mine={mine}
        grouped={false}
        author={author}
        authorId={m.senderId}
        authorAvatar={members.get(m.senderId)?.avatarUrl ?? null}
        createdAt={m.createdAt}
        lang={i18n.language}
        bare
        stamp={phone ? 'under' : undefined}
        nameless={phone && conversationType === 'dm' && !mine}
        department={departmentLabel(members.get(m.senderId)?.department, i18n.language) || undefined}
      >
        <MeetingCard meeting={m.systemEvent.meeting} />
      </Bubble>
    )
  }

  // 频道文件库的更新提醒：虚线框的小卡片，点了直接打开（ADR-0029）
  if (m.systemEvent?.type === 'file_updated') {
    return <FileNoticeCard id={m.id} notice={m.systemEvent.file} author={author} createdAt={m.createdAt} />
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

  const tools = (
    <MessageActions
      message={m}
      meId={me.id}
      mine={mine}
      canReply={canReply}
      phone={phone}
      sheet={sheet}
      onSheetClose={() => setSheet(null)}
      bar={bar}
      onBarClose={closeBar}
      onBarMore={() => {
        if (bar) setSheet({ anchor: bar.anchor, tapped: false, all: true })
        setBar(null)
      }}
      onReact={react}
      onEdit={() => startEdit(m)}
      onDelete={() => setConfirmDelete('open')}
      onHistory={() => setHistory('open')}
      contextAt={menuAt}
      imageId={pressedImage}
      onContextClose={() => setMenuAt(null)}
      conversationType={conversationType}
      members={members}
      toolbar={hovered || focused || active}
      dialogOpen={confirmDelete === 'open' || history === 'open'}
    />
  )
  const tokens = mentionTokens(m, members, me.id, t)
  // 链接卡片：撤回了、正文里已经没有网址（服务器还没来得及推新版本）就不画
  const showCard = !!m.linkPreview && !m.deletedAt && m.body.includes(m.linkPreview.url)
  const attachments = m.attachments ?? []
  const bare = m.body === '' && ((!m.replyToId && !m.forwardedFrom && !m.fileQuote && !m.workCard && attachments.length > 0) || !!m.sticker)
  // 图片、视频的说明在它们下面
  const caption = captionBelow(m.body, attachments)
  // 链接卡片下面只有文字、或者最下面是图的说明时，时间跟在文字最后一行；还有附件的话在附件下面
  const stampInText = phone && (caption || (showCard && attachments.length === 0))
  const plainBody = m.body !== '' && !m.body.includes(IMAGE_MARK)
  const words = plainBody && (
    <>
      <MessageText body={m.body} tokens={tokens} />
      {stampInText && <MessageStamp at={m.createdAt} lang={i18n.language} place="in" />}
    </>
  )
  const textBlock = (
    <>
      {showCard && <LinkCard preview={m.linkPreview!} />}
      {words && (showCard ? <div className="msg-card-text">{words}</div> : caption ? <div className="msg-caption">{words}</div> : words)}
    </>
  )
  // 鼠标右键一行（气泡或旁边的空白）：在鼠标的位置弹出操作菜单（像 Telegram），里面有「多选」
  const openMenu = (e: MouseEvent) => {
    if (!within(e.currentTarget, e.target) || nativeContextMenu(e)) return
    e.preventDefault()
    notePressedImage(e.target)
    setMenuAt({ x: e.clientX, y: e.clientY })
  }
  // 手指点一下气泡：手机上和长按一样弹操作层（像安卓的 Telegram），双击只弹一条表情（像 WhatsApp）；平板上在气泡旁边亮出工具栏。
  // 图片、链接、引用这些自己有用处的，点了做它们自己的事，传不到这里（图片、视频、贴纸、文件也能双击，见 useBubbleTap）。鼠标点的不算：移上来就有工具栏
  const onTap = (e: MouseEvent<HTMLElement>) => {
    if (fromMouse(e) || !within(e.currentTarget, e.target) || pressedElsewhere(e.currentTarget)) return
    if ((e.target as Element).closest(TAP_OWNERS)) return
    if (!phone) return onActivate(active ? null : m.id)
    const anchor = e.currentTarget
    // 正在打字、开着表情面板：这一下是要收掉它们，不弹操作层（连点两下照样出表情，见 useBubbleTap）
    if (!onlyPutsAway()) tapBubble(() => setSheet({ anchor, tapped: true }))
  }
  // 只算键盘过来的焦点（和以前的 :focus-visible 一样）：鼠标点过 👍 焦点留在按钮上，移开后工具栏照样收掉
  const keyboardProps: HTMLAttributes<HTMLDivElement> = {
    onFocus: (e) => {
      if (within(e.currentTarget, e.target) && keyboardFocus(e.target)) setFocused(true)
    },
    onBlur: (e) => {
      if (!within(e.currentTarget, e.relatedTarget)) setFocused(false)
    },
  }
  // 整行的事件：多选时点哪里都是选上 / 取消，气泡里的图片、链接、引用都不响应；
  // 没在多选时，手机上长按空白处进入多选（按在气泡上的交给气泡自己）
  const rowProps: HTMLAttributes<HTMLDivElement> | undefined = selecting
      ? {
          onPointerDown: () => {
            pressedSinceSelect.current = true
          },
          onClickCapture: (e) => {
            e.preventDefault()
            e.stopPropagation()
            if (pressedSinceSelect.current) useMessageSelection.getState().toggle(m.conversationId, m.id)
          },
          onContextMenu: (e) => e.preventDefault(),
        }
      : !phone
        ? { onContextMenu: openMenu, ...keyboardProps }
      : {
          ...rowPress,
          ...keyboardProps,
          onContextMenu: (e) => (fromMouse(e) ? openMenu(e) : rowPress.onContextMenu(e)),
          onTouchStart: (e) => {
            if ((e.target as Element).closest('.msg-body, button, a, .msg-foot')) return
            rowPress.onTouchStart(e)
          },
          style: undefined,
        }

  // 鼠标碰到气泡才算，同一行旁边的空白、名字、下面的小字都不算。
  // 工具栏是它的子元素（压在上一条上面也算），鼠标移到工具栏上不算离开
  const wrapProps: HTMLAttributes<HTMLDivElement> = { onPointerOver: hoverOver, onPointerMove: hoverOver, onPointerLeave: hoverLeave }

  const below = (
    <>
      {editing && <p className="msg-editing-note">{t('chat.editingThis')}</p>}
      {m.reactions.length > 0 && (
        <ReactionTags message={m} members={members} meId={me.id} busy={busy} onReact={react} />
      )}
      {error ? <ErrorNotice error={error} /> : null}
      {/* 气泡下面一行小字：「✎ 编辑于 09:18 · 已发送」，编辑时间直接写出来，点它看编辑记录 */}
      {m.editedAt ? (
        <div className="msg-foot">
          <button
            type="button"
            className="msg-edited"
            title={t('chat.editHistoryLink')}
            aria-label={t('chat.editHistoryOpen', { time: editedTime(m.editedAt, i18n.language) })}
            onClick={(e) => {
              e.stopPropagation()
              setHistory('open')
            }}
          >
            <PencilIcon width={11} height={11} aria-hidden />
            <time dateTime={m.editedAt}>
              {t('chat.editedAt', { time: editedTime(m.editedAt, i18n.language, undefined, true) })}
            </time>
          </button>
          {receipt && <ReceiptLine receipt={receipt} members={members} />}
        </div>
      ) : (
        receipt && <ReceiptLine receipt={receipt} members={members} />
      )}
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
            {m.fileQuote && !m.deletedAt && <FileQuoteCard quote={m.fileQuote} />}
            {m.workCard && !m.deletedAt && <WorkCardView card={m.workCard} />}
          </>
        }
        mine={mine}
        grouped={grouped}
        highlighted={highlighted}
        author={author}
        authorId={m.senderId}
        authorAvatar={avatarOf(members, m.senderId)}
        department={departmentLabel(members.get(m.senderId)?.department, i18n.language) || undefined}
        createdAt={m.createdAt}
        lang={i18n.language}
        tools={tools}
        aside={aside}
        below={below}
        mentioned={mentionsMe(m, me.id)}
        editing={editing}
        bare={bare}
        stamp={phone ? stampPlace(bare, !!m.sticker, attachments) : undefined}
        stampInside={stampInText}
        nameless={phone && conversationType === 'dm' && !mine}
        sticker={!!m.sticker}
        card={showCard}
        active={active}
        hovered={hovered}
        onTap={onTap}
        bodyProps={phone ? {
          ...press,
          onTouchStartCapture: (e) => notePressedImage(e.target),
          onClickCapture: (e) => {
            press.onClickCapture(e)
            if (!e.isPropagationStopped()) holdOpen(e)
          },
          onTouchStart: (e) => {
            press.onTouchStart(e)
            bubbleTouch.onTouchStart(e)
          },
          onTouchMove: (e) => {
            press.onTouchMove(e)
            bubbleTouch.onTouchMove(e)
          },
          onTouchEnd: (e) => {
            press.onTouchEnd()
            bubbleTouch.onTouchEnd(e)
          },
          onTouchCancel: () => {
            press.onTouchCancel()
            bubbleTouch.onTouchCancel()
          },
        } : undefined}
        onProfile={mine ? undefined : () => setCard('open')}
        rowProps={rowProps}
        wrapProps={wrapProps}
        selected={selecting ? selected : undefined}
      >
        {m.sticker && <StickerMessage sticker={m.sticker} />}
        {!caption && textBlock}
        <AttachmentList source={m} attachments={attachments} body={m.body} renderText={(text) => <MessageText body={text} tokens={tokens} />} />
        {caption && textBlock}
      </Bubble>
      {card !== 'never' && <PersonCard userId={m.senderId} open={card === 'open'} onClose={() => setCard('closed')} />}
      {history !== 'never' && (
        <EditHistoryDialog message={m} open={history === 'open'} onClose={() => setHistory('closed')} />
      )}
      {confirmDelete !== 'never' && (
        <DeleteMessageDialog messages={[m]} meId={me.id} open={confirmDelete === 'open'} onClose={() => setConfirmDelete('closed')} />
      )}
    </>
  )
}

/**
 * 这个焦点是不是键盘带过来的。不认识 :focus-visible 的环境（老浏览器、测试）当成是。
 * 鼠标点开的菜单、弹窗关掉后还回来的焦点不算，不然工具栏会一直亮着
 */
function keyboardFocus(el: Element) {
  if (usingPointer()) return false
  try {
    return el.matches(':focus-visible')
  } catch {
    return true
  }
}
