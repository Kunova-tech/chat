import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useBackClose } from '../native/backStack'
import { emojiSrc, splitPictures } from './emojiImage'
import { EmojiPanel } from './EmojiPanel'

/**
 * 输入框上方的表情面板（和贴纸面板一个位置）：点一个表情插到光标处，面板不关，可以连着点几个。
 * Esc 或点面板外面关掉。
 */
export function ComposerEmojiPanel({ onPick, onClose, focusSearch, footer, phone }: {
  onPick: (emoji: string) => void
  onClose: () => void
  focusSearch: boolean
  /** 手机上的样子（分类在上面，搜索框点了底部放大镜才出来），见 EmojiPanel */
  phone?: { searching: boolean; onSearchDone: () => void }
  /** 手机上面板最下面的「表情 | 贴纸」切换 */
  footer?: ReactNode
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  // 安卓返回键先关面板
  useBackClose(true, onClose, ref)

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    const down = (e: PointerEvent) => {
      const target = e.target as Element | null
      // 点表情按钮自己（开 / 关）交给按钮处理；点输入框接着打字时也不关，方便插完表情再改字；
      // 点发送也不关，发完接着选表情（像微信、Telegram）。麦克风不算（它也叫 composer-send）
      if (ref.current?.contains(target) || target?.closest?.('.composer-emoji, .composer-sticker, .composer-editor, .composer-send:not(.composer-mic)')) return
      onClose()
    }
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', down)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', down)
    }
  }, [onClose])

  return (
    <div className="sticker-panel composer-emoji-panel" ref={ref} role="dialog" aria-label={t('chat.emojiPanel')}>
      <EmojiPanel focusSearch={focusSearch} onPick={onPick} phone={phone} />
      {footer}
    </div>
  )
}

/**
 * 垫在输入框（textarea）下面的一层同样排版的字：textarea 只能画系统字体的表情（Windows 上常是黑白的符号），
 * 所以有表情时 textarea 的字设成透明，由这一层把字画出来，表情的位置画成自己的图片（和消息里一样）。
 * 表情本身还留在这一层里（透明），宽度和 textarea 里的完全一样，换行和光标位置对得上。
 */
export function EmojiMirror({ text }: { text: string }) {
  const parts = splitPictures(text)
  return (
    <div className="composer-mirror" aria-hidden="true">
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <span key={i} className="composer-mirror-emoji" style={{ '--emoji': `url("${emojiSrc(p.emoji)}")` } as CSSProperties}>
            {p.emoji}
          </span>
        ),
      )}
      {/* textarea 最后一个换行后面还有一行：补一个字，免得这一层少一行 */}
      {text.endsWith('\n') ? ' ' : null}
    </div>
  )
}
