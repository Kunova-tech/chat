import { avatarHue, initials } from '../lib/format'

export function Avatar({ name, seed, size = 36 }: { name: string; seed?: string; size?: number }) {
  const hue = avatarHue(seed ?? name)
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
      {initials(name)}
    </span>
  )
}
