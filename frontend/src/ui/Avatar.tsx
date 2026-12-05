import { useState } from 'react'
import { avatarHue, initials } from '../lib/format'

/**
 * 头像：有照片显示照片，没有或者加载失败就画名字缩写。照片地址变了（换了照片）会重新试一次。
 * text 是已经算好的缩写（比如团队头像用 teamInitials），给了就照画，不再按人名规则缩一次
 */
export function Avatar({
  name,
  text,
  seed,
  size = 36,
  src,
}: {
  name: string
  text?: string
  seed?: string
  size?: number
  src?: string | null
}) {
  const hue = avatarHue(seed ?? name)
  // 记下加载失败的那个地址，不用 effect 重置：地址一变自然就不相等了
  const [failed, setFailed] = useState<string | null>(null)
  const photo = src && src !== failed ? src : null
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        background: `linear-gradient(140deg, hsl(${hue} 70% 62%), hsl(${hue + 24} 62% 46%))`,
      }}
    >
      {photo ? (
        <img className="avatar-photo" src={photo} alt="" loading="lazy" decoding="async" onError={() => setFailed(photo)} />
      ) : (
        text ?? initials(name)
      )}
    </span>
  )
}
