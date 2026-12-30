import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { markConversationActivityRead, useActivityUnread } from '../api/activity'
import { ApiError } from '../api/client'
import { patchConversation, useMyPresence, useReads } from '../api/conversations'
import { closeNotices } from '../notifications/closeNotices'
import type { Attachment, Conversation, Message } from '../api/types'
import { errorMessage } from '../lib/errors'
import { formatDate } from '../lib/format'
import { useActiveMessage } from './activeMessage'
import { ConversationAvatar } from './ConversationAvatar'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowDownIcon } from '../ui/icons'
import {
  cancelQueued, deleteQueued, isShownQueued, orderForBody, retryQueued, useAttachmentDrafts, type AttachmentDraft, type QueuedSend,
} from './attachmentDrafts'
import { AttachmentList, type UploadState } from './Attachments'
import { FileQuoteCard } from './FileQuoteCard'
import { ChatPeople, ImageGallery, captionBelow, isMediaAttachment } from './imageGallery'
import { IMAGE_MARK, bodyToSend, isInlineImage } from './inlineImages'
import { centerInList, flashMessage } from './flash'
import { Bubble, MessageItem, Quote } from './MessageItem'
import { useMessageStore, type PendingMessage } from './messageStore'
import { isSubtopic } from './listRules'
import { displayName, type MemberMap } from './names'
import { ChannelIcon } from './ChannelIcon'
import { readReceiptsFor, type Receipt } from './readReceipts'
import { readUpTo } from './realtime'
import { reportRead } from './reportRead'
import { showConversation } from './realtime'
import { loadOlder, openConversation, retry, trimOlder } from './sync'
import { StickerMessage } from './StickerMessage'
import { MessageStamp } from './MessageStamp'
import { stampPlace } from './stampPlace'
import { isUnreadHeld, releaseUnread } from './unreadHold'
import { SelectionBar } from './SelectionBar'
import { MOBILE, useMediaQuery } from './useMediaQuery'

const NO_PENDING: PendingMessage[] = []
const GROUP_WINDOW_MS = 5 * 60 * 1000
const NEAR_BOTTOM_PX = 80
/** 从搜索结果跳过来时，最多往前翻这么多页找那条消息 */
const MAX_JUMP_PAGES = 20

const isActive = () => document.visibilityState === 'visible' && document.hasFocus()

interface Props {
  conversation: Conversation
  title: string
  /** 会话里的人（usePeopleMap 查好的，和标题、输入框用同一份） */
  members: MemberMap
  /** 我能在这里发消息（公告模式下的成员不能）：不能时消息上没有「回复」 */
  canPost?: boolean
  /** 一直标着的那条（从「动态」点开的消息） */
  highlightId?: string
  /** 打开的文件把聊天整个盖住了：这时候来的消息不算看到了，不报已读，通知照样来 */
  covered?: boolean
}

export function MessageList({ conversation: c, title, members, canPost = true, highlightId, covered = false }: Props) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data!
  const people = useMemo(() => ({ members, meId: me.id }), [members, me.id])
  const entry = useMessageStore((s) => s.byConversation[c.id])
  const pending = useMessageStore((s) => s.pending[c.id]) ?? NO_PENDING
  // 自己发的、还没回来的：先是「发送中」的，再是点了发送、文件还在传（或没传上）的，按点发送的顺序。
  // 只拿 id（上传进度一直在变，每一条自己去订），传完变成「发送中」时 key 不变，气泡就地换状态
  const uploadingIds = useAttachmentDrafts((s) => (s.queued[c.id] ?? []).filter(isShownQueued).map((q) => q.id).join(' '))
  const outgoing = useMemo(
    () => [...pending.map((p) => p.clientMsgId), ...uploadingIds.split(' ').filter((id) => id !== '' && !pending.some((p) => p.clientMsgId === id))],
    [pending, uploadingIds],
  )
  const all = entry?.messages
  const messages = useMemo(() => all ?? [], [all])
  // 看大图时能左右翻的：已加载的消息里所有的图和视频，按时间顺序。没变时保持同一份，免得每来一条消息所有图片都重画
  const galleryKey = messages.flatMap((m) => (m.attachments ?? []).filter(isMediaAttachment).map((a) => a.id)).join(',')
  const gallery = useMemo(
    () => messages.flatMap((m) => (m.attachments ?? []).filter(isMediaAttachment)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在图片列表变了时重算
    [galleryKey],
  )
  const [activeId, setActiveId] = useActiveMessage()
  const loaded = entry?.loaded ?? false
  const [loadError, setLoadError] = useState<unknown>(null)
  // 打开会话那一刻读到哪里，用来画「新消息」分隔线。之后读到哪里不影响它
  const [firstUnread] = useState(() => (c.unreadCount > 0 ? c.lastReadSeq + 1 : null))

  const scroller = useRef<HTMLDivElement>(null)
  const topSentinel = useRef<HTMLDivElement>(null)
  const divider = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  /** 上一次知道的滚动位置：比它小才是人往上翻了 */
  const lastTop = useRef(0)
  const [atBottom, setAtBottom] = useState(true)
  const [newBelow, setNewBelow] = useState(false)
  /** 更早的消息放进来之前：原来最早那条在内容里的位置，和滚到了哪里 */
  const anchor = useRef<{ id: string; at: number; top: number } | null>(null)
  /** 上一次画完时底部是什么样（tailKey）：变了才算下面有新东西 */
  const seenTail = useRef('')
  const positioned = useRef(false)
  const loadingOlder = useRef(false)
  const [inFront, setActive] = useState(isActive)
  const active = inFront && !covered

  /** 滚到最底下，并记住滚到了哪里 */
  const stick = (el: HTMLElement) => {
    el.scrollTop = el.scrollHeight
    lastTop.current = el.scrollTop
  }

  /** 这一条的下边沿在列表内容里的位置（和滚到哪里无关）。不看上边沿：接上前文后它上面的头像、名字会收起来，自己也变矮 */
  const placeOf = (id: string) => {
    const el = scroller.current
    const row = document.getElementById(`msg-${id}`)
    return el && row ? row.getBoundingClientRect().bottom - el.getBoundingClientRect().top + el.scrollTop : null
  }

  /**
   * 拉更早的一页。放进列表的前一刻才记位置：等的时候人可能接着滚了，下面也可能来了新消息，
   * 开始拉时记的位置那时已经不对了
   */
  const pullOlder = () => {
    loadingOlder.current = true
    return loadOlder(c.id, () => {
      const oldest = useMessageStore.getState().byConversation[c.id]?.messages[0]
      const at = oldest ? placeOf(oldest.id) : null
      anchor.current = oldest && at !== null && scroller.current ? { id: oldest.id, at, top: scroller.current.scrollTop } : null
    })
      .catch(setLoadError)
      .finally(() => {
        loadingOlder.current = false
        requestAnimationFrame(() => {
          anchor.current = null
        })
      })
  }

  const load = () => {
    openConversation(c.id).catch(setLoadError)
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
  // 最后一条变高（加了表情、有了回复）也算底部有变化，在底部时要跟着滚
  const last = messages.at(-1)
  const tailKey = `${last?.seq ?? 0}:${last?.updatedSeq ?? 0}:${outgoing.length}`

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !loaded) return
    const tailChanged = seenTail.current !== tailKey
    seenTail.current = tailKey
    if (anchor.current) {
      // 上面插入了更早的消息：原来最早那条往下挪了多少，就跟着滚多少，眼前看到的内容不动
      const { id, at, top } = anchor.current
      const now = placeOf(id)
      anchor.current = null
      if (now !== null && !nearBottom.current) {
        el.scrollTop = top + now - at
        lastTop.current = el.scrollTop
        if (tailChanged) setNewBelow(true)
        return
      }
    }
    if (!positioned.current) {
      positioned.current = true
      if (divider.current) {
        centerInList(divider.current)
        // 停在「新消息」分隔线，不算在底部：下面的图片加载完不要把人拉过去（scroll 事件要等下一帧才来）
        nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
        return
      }
    }
    if (nearBottom.current) {
      stick(el)
    } else if (tailChanged) {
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
        void pullOlder()
      },
      { root: scroller.current, rootMargin: '200px 0px 0px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
    // firstSeq：把看得到的都删掉以后顶上一直在屏幕里，要重新看一次才会接着翻
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pullOlder 只看 c.id
  }, [c.id, loaded, entry?.hasOlder, firstSeq])

  // 列表自己变矮、变高（手机弹出、收起键盘，输入框打字长高了）：按下边对齐，紧挨输入框的那几条消息留在原处。
  // 不管的话 scrollTop 不变、下面被截掉，一点输入框眼前就换成上面的旧消息，看起来像整页跳到了上面
  useEffect(() => {
    const el = scroller.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let height = el.clientHeight
    const observer = new ResizeObserver(() => {
      const next = el.clientHeight
      if (next === height) return
      const shrunk = height - next
      height = next
      if (nearBottom.current) stick(el)
      else el.scrollTop += shrunk
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [loaded])

  // 内容自己变高（图片、视频封面、表情图片加载完）：滚到底以后才撑高的，原来贴着底就接着贴着底，
  // 不然打开会话时最后一张图只露出上半截、被输入框挡住。往上翻着看历史的不拉回来，那时内容变高由浏览器的滚动锚定保持眼前不动
  useEffect(() => {
    const el = scroller.current
    const column = el?.firstElementChild
    if (!el || !column || typeof ResizeObserver === 'undefined') return
    let contentHeight = el.scrollHeight
    const observer = new ResizeObserver(() => {
      const next = el.scrollHeight
      const grew = next > contentHeight
      contentHeight = next
      if (grew && nearBottom.current) stick(el)
    })
    observer.observe(column)
    return () => observer.disconnect()
  }, [loaded])

  const onScroll = () => {
    const el = scroller.current!
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
    const movedUp = el.scrollTop < lastTop.current - 1
    lastTop.current = el.scrollTop
    // 滚到底以后，这个事件要等下一帧才来：这当中图片加载完撑高了、输入框长高了，算出来就「不在底部」了，
    // 但人没有往上翻。不能当成在看历史，不然以后都不跟着到底，打开会话就停在中间
    if (nearBottom.current && !near && !movedUp) {
      stick(el)
      return
    }
    nearBottom.current = near
    if (near !== atBottom) setAtBottom(near)
    if (near) setNewBelow(false)
  }

  // 打开了这个会话、窗口在前台，就算全读了（不用滚到底，2026-12-18 起）。稍等一下，避免连续的消息每条都发一次请求
  const lastSeq = Math.max(c.lastSeq, all?.at(-1)?.seq ?? 0)
  // 显示为离线时读的，对方看不到（readHidden）。换回来以后要重新打开这个会话才告诉对方：正开着的不算，
  // 不然一换状态，正看着的这个就露馅了
  const choice = useMyPresence().data
  const hidden = choice === 'offline' && c.type !== 'self'
  const openedHidden = useRef(false)
  useEffect(() => {
    if (hidden) openedHidden.current = true
  }, [hidden])
  useEffect(() => {
    const reveal = c.readHidden === true && choice !== undefined && !hidden && !openedHidden.current
    if (!loaded || !active || (lastSeq <= c.lastReadSeq && !reveal)) return
    // 刚「标为未读」：留在未读状态，离开这个会话再进来才算已读
    if (isUnreadHeld(c.id)) return
    const timer = setTimeout(() => {
      patchConversation(client, c.id, (conv) => ({ ...readUpTo(conv, lastSeq, me.id), readHidden: hidden }))
      reportRead(c.id, lastSeq, hidden)
      // 通知栏里这个会话的通知也收掉（安卓 App、Windows 版、网页推送）
      closeNotices(c.id)
    }, 300)
    return () => clearTimeout(timer)
  }, [client, c.id, c.lastReadSeq, c.readHidden, choice, hidden, lastSeq, loaded, active, me.id])

  // 打开了这个会话、正看着：它在通知栏里的通知就没用了，收掉。不等读到底，也不管是不是早就读过了
  // （从中间的「新消息」处往下看、或者在别的设备上读过时，上面的已读不会发，通知会一直挂着）
  useEffect(() => {
    if (active) closeNotices(c.id)
  }, [c.id, active])

  // 告诉服务器我正看着这个会话：别的设备上就不弹它的通知
  useEffect(() => (covered ? undefined : showConversation(c.id)), [c.id, covered])

  // 在看这个会话、动态里有未读：别人给我点的表情（回应）也算读了。表情不会让会话多出新消息，上面的已读管不到它。
  // 未读数变了（又来了一条）再发一次；看别的会话的未读不会被动到，服务器只清这个会话的
  const activityUnread = useActivityUnread()
  useEffect(() => {
    if (!loaded || !active || activityUnread === 0) return
    const timer = setTimeout(() => markConversationActivityRead(c.id).catch(() => undefined), 300)
    return () => clearTimeout(timer)
  }, [c.id, loaded, active, activityUnread])

  // 离开会话时放开「标为未读」的保持
  useEffect(() => () => releaseUnread(c.id), [c.id])

  // 离开会话：翻过的很早的消息不留在内存里，下次打开只画最新的（回来本来就从最新的看起）
  useEffect(() => () => trimOlder(c.id), [c.id])

  // 从搜索结果打开（?m=消息id&seq=号）：往前翻到那条消息，滚过去闪一下
  const [params, setParams] = useSearchParams()
  const target = params.get('m')
  const targetSeq = Number(params.get('seq') ?? 0)
  const [jumpTick, setJumpTick] = useState(0)
  const [jumpMissed, setJumpMissed] = useState(false)
  const jumpPages = useRef({ target: '', pages: 0 })
  useEffect(() => {
    if (!loaded || !target || loadingOlder.current) return
    if (jumpPages.current.target !== target) jumpPages.current = { target, pages: 0 }
    const done = () =>
      setParams(
        (p) => {
          p.delete('m')
          p.delete('seq')
          return p
        },
        { replace: true },
      )
    const el = document.getElementById(`msg-${target}`)
    if (el) {
      positioned.current = true
      nearBottom.current = false
      centerInList(el)
      flashMessage(el)
      done()
      return
    }
    const oldest = messages[0]?.seq
    if (entry?.hasOlder && oldest !== undefined && oldest > targetSeq && jumpPages.current.pages < MAX_JUMP_PAGES) {
      jumpPages.current.pages++
      void pullOlder().then(() => setJumpTick((n) => n + 1))
      return
    }
    // 太早了没翻到，或者已经撤回了
    setJumpMissed(true)
    done()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pullOlder 只看 c.id
  }, [loaded, target, targetSeq, messages, entry?.hasOlder, c.id, jumpTick, setParams])

  // 「没翻到」的提示过几秒自己消失
  useEffect(() => {
    if (!jumpMissed) return
    const timer = setTimeout(() => setJumpMissed(false), 6000)
    return () => clearTimeout(timer)
  }, [jumpMissed])

  // 右下角的「↓」（像 Telegram）：回到最新消息。离得很远（点置顶、搜索跳到很早的消息）时先一下跳到快到底的地方，
  // 再平滑滚完最后一段，不用看着几百条消息慢慢滚过去
  const jumpToBottom = () => {
    const el = scroller.current
    if (el) {
      const bottom = el.scrollHeight - el.clientHeight
      if (bottom - el.scrollTop > el.clientHeight * 3) el.scrollTop = bottom - el.clientHeight
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
    setNewBelow(false)
  }

  // 已读回执：算出画在我哪几条消息下面（私聊「已读 / 已发送」，小群、频道、话题「已读 n/m」）
  const reads = useReads(c.id).data
  const phone = useMediaQuery(MOBILE)
  const receipts = useMemo(() => {
    const byMessage = new Map<string, Receipt>()
    for (const r of readReceiptsFor(messages, me.id, reads ?? [], c.type)) byMessage.set(r.messageId, r)
    return byMessage
  }, [messages, me.id, reads, c.type])

  const itemFor = (m: Message, grouped: boolean): ReactNode => (
    <MessageItem
      key={m.id}
      message={m}
      grouped={grouped}
      members={members}
      active={activeId === m.id}
      onActivate={setActiveId}
      conversationType={c.type}
      canReply={canPost}
      receipt={receipts.get(m.id)}
      highlighted={m.id === highlightId}
    />
  )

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
      // 撤回的消息、通话记录、系统消息是居中的一行，前后的消息都重新显示头像和名字
      previous.deletedAt === null &&
      m.deletedAt === null &&
      !previous.call &&
      !m.call &&
      !previous.systemEvent &&
      !m.systemEvent &&
      new Date(m.createdAt).getTime() - new Date(previous.createdAt).getTime() < GROUP_WINDOW_MS
    rows.push(itemFor(m, grouped))
    previous = m
  }

  return (
    <ChatPeople value={people}>
    <ImageGallery value={gallery}>
      <div className="msg-scroll" ref={scroller} onScroll={onScroll}>
        <div className="msg-column">
          <div ref={topSentinel} aria-hidden="true" />
          {loaded && !entry?.hasOlder && <Intro conversation={c} title={title} meId={me.id} members={members} />}
          {loaded && entry?.hasOlder && <p className="msg-loading-older">{t('common.loading')}</p>}
          {/* 自己清空过聊天记录：开头写一句，免得以为消息丢了 */}
          {loaded && !entry?.hasOlder && (entry?.clearedSeq ?? 0) > 0 && (
            <p className="msg-cleared">{t('chat.historyCleared')}</p>
          )}
          {jumpMissed && (
            <p className="msg-jump-missed" role="status">
              {t('search.notLoaded')}
            </p>
          )}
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
            {outgoing.map((id) => (
              <PendingRow key={id} conversationId={c.id} clientMsgId={id} members={members} />
            ))}
          </div>
        </div>
        {/* 不在最底下就有（像 Telegram）；下面来了新消息时角上亮一个紫点 */}
        {(newBelow || !atBottom) && (
          <button
            type="button"
            className="jump-latest"
            title={t(newBelow ? 'chat.jumpToNew' : 'chat.jumpToLatest')}
            aria-label={t(newBelow ? 'chat.jumpToNew' : 'chat.jumpToLatest')}
            onClick={jumpToBottom}
          >
            <ArrowDownIcon width={20} height={20} aria-hidden />
            {newBelow && <span className="jump-latest-dot" aria-hidden="true" />}
          </button>
        )}
      </div>
      {/* 手机上多选消息时底部的「已选 n 条 · 转发」 */}
      {phone && <SelectionBar conversationId={c.id} />}
    </ImageGallery>
    </ChatPeople>
  )
}

/** 今天 / 昨天 / 具体日期 */
function dayLabel(iso: string, t: TFunction, lang: string) {
  const day = new Date(iso).toDateString()
  if (day === new Date().toDateString()) return t('chat.today')
  if (day === new Date(Date.now() - 86_400_000).toDateString()) return t('chat.yesterday')
  return formatDate(iso, lang)
}

export function DayDivider({ iso }: { iso: string }) {
  const { t, i18n } = useTranslation()
  const label = dayLabel(iso, t, i18n.language)
  return (
    <div className="day-divider" role="separator">
      <span>{label}</span>
    </div>
  )
}

/** 草稿当成附件来画（id 是草稿的 key）。视频没有本机预览（安卓外壳那边的大文件）画不出第一帧，当普通文件卡片 */
function draftAsAttachment(d: AttachmentDraft): Attachment {
  const video = d.type.startsWith('video/')
  return {
    id: d.key,
    fileName: d.name,
    mimeType: video && !d.previewUrl ? 'application/octet-stream' : d.type,
    size: d.size,
    width: null,
    height: null,
    image: isInlineImage(d.type),
    thumbnail: false,
  }
}

/** 还在传的那条：正文、附件（和发出去时一样的顺序）、每个附件的进度、整条的进度（按文件大小算） */
function uploadingView(q: QueuedSend) {
  const body = bodyToSend(q.text)
  const ordered = orderForBody(body, q.drafts)
  const uploads = new Map<string, UploadState>(ordered.map((d) => [d.key, {
    url: d.previewUrl,
    progress: d.status === 'done' ? 1 : d.progress,
    failed: d.status === 'failed',
  }]))
  const total = ordered.reduce((n, d) => n + Math.max(d.size, 1), 0)
  const done = ordered.reduce((n, d) => n + uploads.get(d.key)!.progress * Math.max(d.size, 1), 0)
  return {
    body, attachments: ordered.map(draftAsAttachment), uploads,
    percent: total === 0 ? 100 : Math.round((100 * done) / total),
  }
}

/**
 * 自己发的、服务器还没收到的一条：「发送中」「没发出去」（sync 的 pending），或者点了发送、文件还在传 / 没传上的（attachmentDrafts 的 queued）。
 * 两种是同一个 clientMsgId：传完交给 send 以后还是这个气泡，只是从「上传中」变成「发送中」，图片、视频不重画
 */
export function PendingRow({ conversationId, clientMsgId, members }: { conversationId: string; clientMsgId: string; members: MemberMap }) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const phone = useMediaQuery(MOBILE)
  const p = useMessageStore((s) => s.pending[conversationId]?.find((x) => x.clientMsgId === clientMsgId))
  const q = useAttachmentDrafts((s) => s.queued[conversationId]?.find((x) => x.id === clientMsgId))
  const upload = useMemo(() => (!p && q && isShownQueued(q) ? uploadingView(q) : null), [p, q])
  if (!p && !(q && upload)) return null
  const discard = () => useMessageStore.getState().removePending(conversationId, clientMsgId)
  const body = p ? p.body : upload!.body
  const replyToId = p ? p.replyToId : (q!.replyTo?.id ?? null)
  // 还在传时回复的那条在手里（点发送时记下的），列表里没加载到也能显示引用
  const reply = p ? null : q!.replyTo
  const preview = reply
    ? { id: reply.id, senderId: reply.senderId, body: reply.body, deleted: reply.deletedAt !== null, sticker: reply.sticker ?? null }
    : null
  const attachments = p ? p.attachments : upload!.attachments
  const sticker = p?.sticker
  const status = p ? (
    p.status === 'sending' ? (
      <p className="msg-status">{t('chat.sending')}</p>
    ) : (
      <p className="msg-status is-failed" role="alert">
        {t('chat.failed', { reason: errorMessage(new ApiError(0, p.errorCode ?? 'unknown'), t) })}
        <button type="button" className="link-button" onClick={() => retry(conversationId, clientMsgId)}>
          {t('chat.retry')}
        </button>
        <button type="button" className="link-button" onClick={discard}>
          {t('chat.discard')}
        </button>
      </p>
    )
  ) : q!.state === 'waiting' ? (
    // 还在传：进度和「取消」（不发了，字和文件放回输入框）。只有字、在等前面那条的，写「发送中」
    <p className="msg-status is-uploading">
      {q!.drafts.length === 0 ? t('chat.sending') : t('chat.uploading', { percent: upload!.percent })}
      <button type="button" className="link-button" title={t('chat.queuedCancel')} onClick={() => cancelQueued(conversationId, clientMsgId)}>
        {t('chat.cancelSend')}
      </button>
    </p>
  ) : (
    <p className="msg-status is-failed" role="alert">
      {t('chat.queuedFailed')}
      <button type="button" className="link-button" onClick={() => retryQueued(conversationId, clientMsgId)}>
        {t('chat.retry')}
      </button>
      <button type="button" className="link-button" onClick={() => cancelQueued(conversationId, clientMsgId)}>
        {t('chat.putBack')}
      </button>
      <button type="button" className="link-button" onClick={() => deleteQueued(conversationId, clientMsgId)}>
        {t('chat.discard')}
      </button>
    </p>
  )
  const fileQuote = p ? p.fileQuote : q!.fileQuote
  const caption = captionBelow(body, attachments)
  const bare = body === '' && ((!replyToId && !fileQuote && attachments.length > 0) || !!sticker)
  return (
    <Bubble mine grouped={false} author={me.displayName} authorId={me.id} createdAt={p?.createdAt ?? q!.createdAt} lang={i18n.language}
      below={status} dim bare={bare} sticker={!!sticker} stamp={phone ? stampPlace(bare, !!sticker, attachments) : undefined}
      stampInside={phone && caption}>
      {replyToId && <Quote conversationId={conversationId} replyToId={replyToId} preview={preview} members={members} />}
      {fileQuote && <FileQuoteCard quote={fileQuote} />}
      {sticker && <StickerMessage sticker={sticker} interactive={false} />}
      {!caption && !body.includes(IMAGE_MARK) && body}
      <AttachmentList attachments={attachments} body={body} renderText={(text) => text} uploads={upload?.uploads} />
      {caption && (
        <div className="msg-caption">
          {body}
          {phone && <MessageStamp at={p?.createdAt ?? q!.createdAt} lang={i18n.language} place="in" />}
        </div>
      )}
    </Bubble>
  )
}

function Intro(props: { conversation: Conversation; title: string; meId: string; members: MemberMap }) {
  const { conversation: c, title, meId, members } = props
  const { t } = useTranslation()
  return (
    <div className="convo-intro">
      <span className="convo-intro-mark" aria-hidden="true">
        {c.type === 'channel' ? (
          <ChannelIcon conversation={c} className="convo-intro-topic" />
        ) : (
          <ConversationAvatar conversation={c} members={members} meId={meId} title={title} size={56} />
        )}
      </span>
      <h2 className="convo-intro-title">{c.parentId ? c.name : title}</h2>
      <p className="convo-intro-text">
        {c.parentId
          ? t(isSubtopic(c) ? (c.parentWorkgroup ? 'subtopics.introWorkgroup' : 'subtopics.intro') : c.workgroup ? 'workgroups.intro' : c.createdBy ? 'topics.intro' : 'topics.introNoOpener', {
              channel: c.parentName ?? '',
              name: c.createdBy ? displayName(members, c.createdBy, t) : '',
              count: c.memberIds.length,
            })
          : c.type === 'channel'
          ? c.isDefault
            ? t('chat.introDefault', { name: title })
            : c.isPrivate
              ? t('chat.introPrivate', { name: title })
              : t('chat.introChannel', { name: title })
          : c.type === 'self'
            ? t('chats.notesIntro')
            : c.type === 'dm'
              ? t('chat.introDirect', { name: title })
              : t('chat.introGroup', { count: c.memberIds.length })}
      </p>
    </div>
  )
}
