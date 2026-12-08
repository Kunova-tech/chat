import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { usePinnedMessages } from '../api/conversations'
import type { PinnedMessage } from '../api/types'
import { EmojiText } from './EmojiImg'
import { useMessageStore } from './messageStore'
import { displayName, type MemberMap } from './names'
import { stickerLabel } from './stickerText'

/**
 * 会话顶部的置顶横幅：最新置顶的一条「📌 名字：开头…」，点它跳到那条消息（MessageList 认 ?m=&seq=，
 * 没加载到的早期消息会自己往前翻）。有好几条时右边有「共 N 条」，点开列出全部。没有置顶就什么都不画。
 * 置顶变了服务器推 conversation.pins，直接写进缓存，这里跟着变。
 */
export function PinnedBanner({ conversationId, members }: { conversationId: string; members: MemberMap }) {
  const { t } = useTranslation()
  const all = usePinnedMessages(conversationId, true)
  // 自己清空了、只对自己删掉了的消息，置顶也不显示（置顶本身是大家共用的，别人照常看得到）
  const clearedSeq = useMessageStore((s) => s.byConversation[conversationId]?.clearedSeq ?? 0)
  const hidden = useMessageStore((s) => s.byConversation[conversationId]?.hidden)
  const pins = all.filter((p) => p.seq > clearedSeq && !hidden?.includes(p.messageId))
  const [, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLElement>(null)
  const count = useRef<HTMLButtonElement>(null)

  // 展开着时：点到别处收起
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  if (pins.length === 0) return null

  const jump = (pin: PinnedMessage) => {
    setOpen(false)
    setParams(
      (p) => {
        p.set('m', pin.messageId)
        p.set('seq', String(pin.seq))
        return p
      },
      { replace: true },
    )
  }
  const line = (pin: PinnedMessage) => {
    const text = pin.sticker ? stickerLabel({ emoji: pin.excerpt || null }, t) : pin.excerpt
    return `📌 ${t('chat.pinnedBy', { name: displayName(members, pin.senderId, t), text })}`
  }

  return (
    <section
      ref={box}
      className="pinned-banner"
      aria-label={t('chat.pinnedMessages')}
      onKeyDown={(e) => {
        // Esc 收起列表，焦点回到「共 N 条」
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
          count.current?.focus()
        }
      }}
    >
      <div className="pinned-banner-row">
        <button type="button" className="pinned-banner-main" onClick={() => jump(pins[0])}>
          <span className="name-clip"><EmojiText text={line(pins[0])} /></span>
        </button>
        {pins.length > 1 && (
          <button
            ref={count}
            type="button"
            className="pinned-banner-count"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {t('chat.pinnedCount', { count: pins.length })}
          </button>
        )}
      </div>
      {open && pins.length > 1 && (
        <ul className="pinned-banner-list">
          {pins.map((pin) => (
            <li key={pin.messageId}>
              <button type="button" className="pinned-banner-main" onClick={() => jump(pin)}>
                <span className="name-clip"><EmojiText text={line(pin)} /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
