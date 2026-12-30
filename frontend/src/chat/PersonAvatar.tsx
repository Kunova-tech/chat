import { useMe } from '../api/account'
import { shownStatusOf, useMyPresence, usePresenceOf, type PresenceStatus } from '../api/conversations'
import { Avatar } from '../ui/Avatar'
import { presenceDotClass } from './presence'

/** 一个人头像上该显示的状态。自己的按自己设的算（在线名单里常常没有自己，见 useStatusOf） */
function usePersonStatus(userId: string | undefined): PresenceStatus {
  const meId = useMe().data?.id
  const mine = shownStatusOf(useMyPresence().data)
  const theirs = usePresenceOf(userId)
  return userId !== undefined && userId === meId ? mine : theirs
}

/**
 * 人的头像，角上带在线状态。凡是显示一个人的头像都用这个，不要直接用 Avatar（那个留给团队、群图标）。
 * active 是 false（账号停用了）或者不知道是谁（没有 userId）就不带状态。
 * corner：右下角已经有别的标记时（动态里的种类小圆标）放右上角
 */
export function PersonAvatar({
  userId,
  name,
  size = 36,
  src,
  active = true,
  corner = 'bottom',
}: {
  userId?: string | null
  name: string
  size?: number
  src?: string | null
  active?: boolean
  corner?: 'bottom' | 'top'
}) {
  const id = userId ?? undefined
  const status = usePersonStatus(id)
  // 标记跟着头像大小变，中心落在头像的圆边上（45° 那一点），小头像不会被盖住一大块
  const dot = Math.min(22, Math.round(size * 0.3) + 3)
  const ring = size < 30 ? 1.5 : size < 50 ? 2 : 3
  const offset = Math.round(size * 0.146 - dot / 2 - ring)
  return (
    <Avatar
      name={name}
      seed={id}
      size={size}
      src={src}
      mark={
        id && active ? (
          <span
            className={presenceDotClass(status)}
            style={{ width: dot, height: dot, borderWidth: ring, right: offset, [corner]: offset, ...(corner === 'top' && { bottom: 'auto' }) }}
          />
        ) : undefined
      }
    />
  )
}
