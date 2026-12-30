import { useState, type ReactNode } from 'react'
import { avatarHue, initials } from '../lib/format'

/**
 * 头像：有照片显示照片，没有或者加载失败就画名字缩写。照片地址变了（换了照片）会重新试一次。
 * text 是已经算好的缩写（比如团队头像用 teamInitials），给了就照画，不再按人名规则缩一次
 * mark 是压在角上的标记（人的在线状态，见 chat/PersonAvatar）
 */
export function Avatar({
  name,
  text,
  seed,
  size = 36,
  src,
  mark,
}: {
  name: string
  text?: string
  seed?: string
  size?: number
  src?: string | null
  mark?: ReactNode
}) {
  const hue = avatarHue(seed ?? name)
  // 记下加载失败的那个地址，不用 effect 重置：地址一变自然就不相等了
  const [failed, setFailed] = useState<string | null>(null)
  const photo = src && src !== failed ? src : null
  return (
    <span
      className={mark ? 'avatar has-mark' : 'avatar'}
      aria-hidden="true"
      // 底色和字色按名字取一个色相，深浅由主题决定（tokens.css 的 --av-*）：深色是暗底亮字，浅色是浅底深字。
      // 不用鲜艳的渐变：一屏头像多了很花
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        ['--hue' as string]: hue,
      }}
    >
      {photo ? (
        <img className="avatar-photo" src={photo} alt="" loading="lazy" decoding="async" onError={() => setFailed(photo)} />
      ) : (
        text ?? initials(name)
      )}
      {mark}
    </span>
  )
}
