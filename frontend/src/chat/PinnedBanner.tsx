import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { usePinnedMessages } from '../api/conversations'
import { useBackClose } from '../native/backStack'
import type { PinnedMessage } from '../api/types'
import { EmojiText } from './EmojiImg'
import { useMessageStore } from './messageStore'
import { displayName, type MemberMap } from './names'
import { stickerLabel } from './stickerText'

/**
 * 会话顶部的置顶横幅「📌 名字：开头…」，点它跳到那条消息（MessageList 认 ?m=&seq=，没加载到的早期消息会自己往前翻）。
 * 像 Telegram：先显示最新置顶的一条，点一下跳过去，横幅换成下一条（再早一点的），到最后一条后再回到最新的。
 * 有好几条时上面一行小字「置顶 2/3」、左边一根分段的竖条标出现在是第几条，右边有「共 N 条」，点开列出全部。
 * 没有置顶就什么都不画。置顶变了服务器推 conversation.pins，直接写进缓存，这里跟着变（从最新的重新开始）。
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
  // 现在横幅上显示第几条（0 是最新的）。记下当时的置顶名单，名单变了就从最新的重新开始
  const pinKey = pins.map((p) => p.messageId).join()
  const [at, setAt] = useState({ key: pinKey, index: 0 })
  const current = at.key === pinKey ? Math.min(at.index, Math.max(pins.length - 1, 0)) : 0
  const box = useRef<HTMLElement>(null)
  const count = useRef<HTMLButtonElement>(null)
  useBackClose(open, () => setOpen(false))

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
  const several = pins.length > 1

  // 跳到第 k 条，横幅接着显示它的下一条（到头了回到最新的）
  const jump = (k: number) => {
    const pin = pins[k]
    setOpen(false)
    setAt({ key: pinKey, index: (k + 1) % pins.length })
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
        <button type="button" className="pinned-banner-main" onClick={() => jump(current)}>
          {several && (
            // 左边的竖条：几条置顶分几段，现在这条亮（只是看的，读屏听上面那行「置顶 2/3」）
            <span className="pinned-banner-bar" aria-hidden="true">
              {pins.map((pin, i) => (
                <span key={pin.messageId} className={i === current ? 'is-current' : undefined} />
              ))}
            </span>
          )}
          <span className="pinned-banner-text">
            {several && (
              <span className="pinned-banner-position">
                {t('chat.pinnedPosition', { index: current + 1, count: pins.length })}
              </span>
            )}
            <span className="name-clip"><EmojiText text={line(pins[current])} /></span>
          </span>
        </button>
        {several && (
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
      {open && several && (
        <ul className="pinned-banner-list">
          {pins.map((pin, k) => (
            <li key={pin.messageId}>
              <button type="button" className="pinned-banner-main" onClick={() => jump(k)}>
                <span className="name-clip"><EmojiText text={line(pin)} /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
