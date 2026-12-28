import { Avatar } from './Avatar'

/** 拼图里的一个人：名字用来画缩写，src 是照片（没有就画他自己的缩写头像） */
export interface GroupAvatarPerson {
  id: string
  name: string
  src?: string | null
}

/** 拼图最多放几格；人多了第四格显示「+N」 */
const MAX_CELLS = 4
/** 比这个小的头像（列表、顶部）四格太挤、缩写看不清，只叠前两个人 */
const GRID_MIN_SIZE = 48

/**
 * 小群的头像：有自己上传的图标就显示图标；没有就用其他成员的头像拼一个（像 Teams）：
 * 两个人斜着叠在一起，三个人及以上排成两行（最多四格，超过四个人时第四格写还有几个人）；
 * 小头像（列表、顶部）不排四格，只叠前两个人。
 * people 不含自己；一个人都没有时画群名的缩写。
 */
export function GroupAvatar({
  iconUrl,
  people,
  name,
  seed,
  size = 36,
}: {
  iconUrl?: string | null
  people: GroupAvatarPerson[]
  name: string
  seed: string
  size?: number
}) {
  const box = { width: size, height: size }
  if (iconUrl || people.length < 2) {
    // 单个头像：图标，或者（群里只剩一个人、没有人时）那个人 / 群名的缩写
    const only = people[0]
    return (
      <span className="group-avatar is-single" aria-hidden="true" style={box}>
        {iconUrl ? (
          <Avatar name={name} seed={seed} size={size} src={iconUrl} />
        ) : (
          <Avatar name={only?.name || name} seed={only?.id ?? seed} size={size} src={only?.src} />
        )}
      </span>
    )
  }
  if (people.length === 2 || size < GRID_MIN_SIZE) {
    const mini = Math.round(size * 0.66)
    return (
      <span className="group-avatar is-pair" aria-hidden="true" style={box} data-count={2}>
        {people.slice(0, 2).map((p, i) => (
          <span key={p.id} className={`group-avatar-cell is-${i === 0 ? 'back' : 'front'}`}>
            <Avatar name={p.name} seed={p.id} size={mini} src={p.src} />
          </span>
        ))}
      </span>
    )
  }
  const shown = people.length > MAX_CELLS ? people.slice(0, MAX_CELLS - 1) : people.slice(0, MAX_CELLS)
  const more = people.length - shown.length
  // 边距、间隔按头像大小算（写成百分比会按外层的宽度算，外层一宽就撑大）；两格加间隔和边距正好放满，不会切掉
  const pad = Math.round(size * 0.07)
  const gap = Math.round(size * 0.04)
  const mini = Math.floor((size - pad * 2 - gap) / 2)
  return (
    <span className="group-avatar is-grid" aria-hidden="true" style={{ ...box, padding: pad, gap }} data-count={Math.min(people.length, MAX_CELLS)}>
      {shown.map((p) => (
        <span key={p.id} className="group-avatar-cell">
          <Avatar name={p.name} seed={p.id} size={mini} src={p.src} />
        </span>
      ))}
      {more > 0 && (
        <span className="group-avatar-cell">
          <Avatar name="" seed={seed} size={mini} text={more > 9 ? '9+' : `+${more}`} />
        </span>
      )}
    </span>
  )
}
