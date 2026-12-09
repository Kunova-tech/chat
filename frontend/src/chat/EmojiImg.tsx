import { useState } from 'react'
import { emojiSrc, splitEmoji } from './emojiImage'

/**
 * 一个表情，用自己的图片显示（所有设备一样）。没下载好时是一个闪动的灰点（第一次打开表情面板会看到，之后浏览器记住了就直接出来）。
 * 没有图、或者图片打不开（断网），就用文字。alt 是表情本身：读屏念得出来，复制的时候也是表情。
 */
export function Emoji({ emoji, className }: { emoji: string; className?: string }) {
  // 换了表情就换一个新的图片元素：同一个 <img> 改 src 时，懒加载的图在弹窗里可能一直显示旧的那张，加载状态也会留着上一个的
  return <EmojiImage key={emoji} emoji={emoji} className={className} />
}

function EmojiImage({ emoji, className }: { emoji: string; className?: string }) {
  const src = emojiSrc(emoji)
  const [state, setState] = useState<'loading' | 'ready' | 'broken'>('loading')
  if (!src || state === 'broken') return <span className={className}>{emoji}</span>
  return (
    <img
      className={`emoji${state === 'loading' ? ' is-loading' : ''}${className ? ` ${className}` : ''}`}
      src={src}
      alt={emoji}
      draggable={false}
      loading="lazy"
      decoding="async"
      onLoad={() => setState('ready')}
      onError={() => setState('broken')}
    />
  )
}

/** 一段文字，里面的表情换成图片（消息正文、预览、名字后面的状态这类） */
export function EmojiText({ text }: { text: string }) {
  const parts = splitEmoji(text)
  if (parts.length === 1 && typeof parts[0] === 'string') return parts[0]
  return parts.map((p, i) => (typeof p === 'string' ? p : <Emoji key={i} emoji={p.emoji} />))
}
