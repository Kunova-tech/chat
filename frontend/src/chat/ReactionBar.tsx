import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useBackClose } from '../native/backStack'
import { CirclePlusIcon } from '../ui/icons'
import { Emoji } from './EmojiImg'

/** 刚弹出来的这一会儿（毫秒）再点不算：手快多点了一下，不能点中刚冒出来的表情，也不能马上又收掉 */
const JUST_OPENED_MS = 300
/** 离气泡、屏幕边多远 */
const GAP = 6
const EDGE = 8
/** 气泡顶上放不下时，离手指点的地方多远 */
const FINGER = 28

/**
 * 手机上双击消息弹出的一条表情（像 WhatsApp）：聊天不变暗，没有菜单，点一个就放上去；最右「＋」打开全部表情。
 * 贴在气泡上面；气泡顶上没地方（消息很长、在最上面）就放在手指点的地方旁边。点别处、滚动、返回键收掉。
 * 挂在 body 上、固定定位（消息列表会裁掉超出的部分），列表自己动了跟着气泡走。
 */
export function ReactionBar({ anchor, tapY, mine, quick, isPressed, onReact, onMore, onClose }: {
  /** 双击的那块气泡 */
  anchor: HTMLElement
  /** 点在气泡顶边往下多少像素 */
  tapY: number
  mine: boolean
  quick: readonly string[]
  isPressed: (emoji: string) => boolean
  onReact: (emoji: string) => void
  /** 点了「＋」 */
  onMore: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [opened] = useState(() => performance.now())
  useBackClose(true, onClose)

  useLayoutEffect(() => {
    const place = () => {
      const bar = ref.current
      if (!bar) return
      const rect = anchor.getBoundingClientRect()
      const list = anchor.closest('.msg-scroll')?.getBoundingClientRect()
      const height = bar.offsetHeight
      const highest = Math.max(0, list?.top ?? 0) + EDGE
      const lowest = Math.min(window.innerHeight, list?.bottom || window.innerHeight) - EDGE - height
      const finger = rect.top + tapY
      let top = rect.top - GAP - height
      if (top < highest) top = finger - FINGER - height
      if (top < highest) top = finger + FINGER
      const left = mine ? rect.right - bar.offsetWidth : rect.left
      bar.style.top = `${Math.max(highest, Math.min(top, lowest))}px`
      bar.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - EDGE - bar.offsetWidth))}px`
    }
    place()
    // 来了新消息、键盘收起：列表自己会动，跟着走
    document.addEventListener('scroll', place, { capture: true, passive: true })
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor, tapY, mine])

  useEffect(() => {
    const away = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return
      if (performance.now() - opened >= JUST_OPENED_MS) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('wheel', away, { capture: true, passive: true })
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('wheel', away, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [opened, onClose])

  return createPortal(
    <div
      ref={ref}
      className={`msg-focus-emoji msg-react-bar${mine ? ' is-mine' : ''}`}
      role="group"
      aria-label={t('chat.react')}
      onContextMenu={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        // 键盘的点击 detail 是 0，照常算
        if (e.detail === 0 || performance.now() - opened >= JUST_OPENED_MS) return
        e.preventDefault()
        e.stopPropagation()
      }}
      // 挂在 body 上，但 React 的事件还会冒到消息上：在这里拦住
      onClick={(e) => e.stopPropagation()}
    >
      {quick.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={emoji}
          aria-pressed={isPressed(emoji)}
          onClick={() => {
            onClose()
            onReact(emoji)
          }}
        >
          <Emoji emoji={emoji} />
        </button>
      ))}
      <button type="button" aria-label={t('chat.moreEmoji')} onClick={onMore}>
        <CirclePlusIcon />
      </button>
    </div>,
    document.body,
  )
}
