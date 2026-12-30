import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { conversationKey, conversationPath, fetchMessages, unpinMessage, usePinnedMessages } from '../api/conversations'
import type { Conversation, Message, PinnedMessage } from '../api/types'
import { errorMessage } from '../lib/errors'
import { PersonAvatar } from './PersonAvatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ArrowRightIcon } from '../ui/icons'
import { useActiveMessage } from './activeMessage'
import { EmojiText } from './EmojiImg'
import { MessageItem } from './MessageItem'
import { DayDivider } from './MessageList'
import { useMessageStore } from './messageStore'
import { displayName, type MemberMap } from './names'

/** 置顶的那一整条消息：按 seq 拉「它之前（含它）的一条」，就是它自己。被我删掉、清空了的拿不到，是 null */
const pinnedMessageKey = (conversationId: string, messageId: string) => ['pinnedMessage', conversationId, messageId] as const

async function fetchPinned(conversationId: string, pin: PinnedMessage): Promise<Message | null> {
  const page = await fetchMessages(conversationId, { before: pin.seq + 1, limit: 1 })
  return page.messages.find((m) => m.id === pin.messageId) ?? null
}

/** 和上一条连着显示（不重复头像和名字）：同一个人、同一天、都是普通消息，和聊天里一样 */
function continues(prev: Message | null, m: Message | null) {
  if (!prev || !m) return false
  const plain = (x: Message) => x.deletedAt === null && !x.call && !x.systemEvent
  return prev.senderId === m.senderId && new Date(prev.createdAt).toDateString() === new Date(m.createdAt).toDateString() &&
    plain(prev) && plain(m)
}

/**
 * 会话的「置顶」分页，照 Telegram 的置顶消息页：就是一段只有置顶消息的聊天，
 * 气泡和聊天里一模一样（图片、文件、表情、右键菜单都在），按发出的先后排、靠底、最新的在最下面。
 * 鼠标移到消息上，气泡旁边出现「→」跳回聊天里那条；取消单条在右键（手机长按）菜单里，
 * 最下面一整条是「取消全部置顶」。
 * 消息先用消息列表里已经有的（推送会更新它），没有再单独拉一次。
 * canPin：公告模式下的成员不能置顶 / 取消置顶（服务器也会拒绝），没有最下面那一条
 */
export function PinsTab({ conversation: c, members, canPin = true }: { conversation: Conversation; members: MemberMap; canPin?: boolean }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const pins = usePinnedMessages(c.id, true)
  const loaded = useMessageStore((s) => s.byConversation[c.id]?.messages)
  const fetched = useQueries({
    queries: pins.map((p) => ({
      queryKey: pinnedMessageKey(c.id, p.messageId),
      queryFn: () => fetchPinned(c.id, p),
      // 消息列表里已经有这条就不用再拉
      enabled: !loaded?.some((m) => m.id === p.messageId),
      staleTime: 30_000,
    })),
  })
  const [activeId, setActiveId] = useActiveMessage()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  // 按发出的先后排，和聊天里一样（最新的在最下面）
  const ordered = pins
    .map((p, i) => ({ pin: p, query: fetched[i], message: loaded?.find((m) => m.id === p.messageId) ?? fetched[i]?.data ?? null }))
    .sort((a, b) => a.pin.seq - b.pin.seq)
  const ready = ordered.every((e) => e.message || !e.query?.isPending)

  // 像聊天一样从最下面开始看
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && ready) el.scrollTop = el.scrollHeight
  }, [ready, pins.length])

  if (pins.length === 0) return <p className="convo-tab-empty">{t('details.noPins')}</p>

  const jump = (p: PinnedMessage) => navigate(`${conversationPath(c)}?m=${p.messageId}&seq=${p.seq}`)

  // 先从缓存里拿掉（横幅、分页上的数字马上跟着变），失败了再按服务器的来
  const unpinAll = async () => {
    const ids = pins.map((p) => p.messageId)
    setError(null)
    setBusy(true)
    const key = conversationKey(c.id)
    client.setQueryData<Conversation>(key, (old) =>
      old ? { ...old, pinnedMessages: (old.pinnedMessages ?? []).filter((p) => !ids.includes(p.messageId)) } : old,
    )
    try {
      await Promise.all(ids.map((id) => unpinMessage(id)))
    } catch (e) {
      setError(errorMessage(e, t))
    } finally {
      setBusy(false)
      void client.invalidateQueries({ queryKey: key })
    }
  }

  return (
    <div className="pins-tab">
      <div className="msg-scroll" ref={scroller}>
        <div className="msg-column pins-column">
          {ordered.map((entry, i) => {
            const { pin: p, query, message } = entry
            const prev = i > 0 ? ordered[i - 1] : null
            const iso = message?.createdAt ?? p.createdAt
            const newDay = !prev || new Date(prev.message?.createdAt ?? prev.pin.createdAt).toDateString() !== new Date(iso).toDateString()
            const goTo = (
              <button type="button" className="pin-goto" title={t('chat.pinJump')} aria-label={t('chat.pinJump')} onClick={() => jump(p)}>
                <ArrowRightIcon width={18} height={18} aria-hidden />
              </button>
            )
            return (
              <div key={p.messageId} className="pin-entry">
                {newDay && <DayDivider iso={iso} />}
                {message ? (
                  <MessageItem
                    message={message}
                    grouped={!newDay && continues(prev?.message ?? null, message)}
                    members={members}
                    active={activeId === message.id}
                    onActivate={setActiveId}
                    conversationType={c.type}
                    canReply={canPin}
                    aside={goTo}
                  />
                ) : (
                  // 还在拉、或者拉不到（被我删掉了）：先显示摘要，点了跳过去
                  <button type="button" className="convo-tab-row" onClick={() => jump(p)} aria-busy={query?.isPending || undefined}>
                    <PersonAvatar name={displayName(members, p.senderId, t)} userId={p.senderId} size={36} src={members.get(p.senderId)?.avatarUrl ?? null} />
                    <span className="convo-tab-text">
                      <span className="convo-tab-meta">
                        {displayName(members, p.senderId, t)} · {new Date(p.createdAt).toLocaleDateString(i18n.language)}
                      </span>
                      <span className="convo-tab-excerpt">
                        <EmojiText text={p.excerpt} />
                      </span>
                    </span>
                  </button>
                )}
              </div>
            )
          })}
          {error && (
            <p className="pins-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
      {canPin && (
        <button
          type="button"
          className="pins-footer"
          disabled={busy}
          onClick={() => (pins.length > 1 ? setConfirmAll(true) : void unpinAll())}
        >
          {pins.length > 1 ? t('chat.unpinAll', { count: pins.length }) : t('chat.unpinMessage')}
        </button>
      )}
      <Dialog
        open={confirmAll}
        title={t('chat.unpinAllTitle', { count: pins.length })}
        onClose={() => setConfirmAll(false)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setConfirmAll(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmAll(false)
                void unpinAll()
              }}
            >
              {t('chat.unpinAllConfirm')}
            </Button>
          </>
        }
      >
        <p>{t('chat.unpinAllText')}</p>
      </Dialog>
    </div>
  )
}
