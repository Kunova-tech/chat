import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import type { PresenceStatus } from '../api/conversations'
import { useMembers } from '../api/teams'
import type { Conversation } from '../api/types'
import { departmentLabel } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { displayName, type MemberMap } from './names'
import { presenceDotClass, presenceLabel, useStatusOf } from './presence'
import { useLastSeenTexts } from './usePresenceText'

/** 在线的排前面：在线、忙碌、请勿打扰、马上回来、离开，最后是离线 */
const RANK: Record<PresenceStatus, number> = { online: 0, busy: 1, dnd: 2, brb: 3, away: 4, offline: 5 }

type GroupKey = 'leads' | 'owner' | 'admins' | 'members'

/**
 * 详情面板里的成员（2026-12 照「频道页」草图）：按角色分组，组名后面写人数；
 * 频道分「负责人」（团队里的 admin）和「成员」，群分「群主」「管理员」「成员」。
 * 每组里在线的在前，离线的放最后、颜色淡一点。名字下面一行：不是「在线」的写状态（忙碌、请勿打扰…，离开、离线的写最后在线时间），在线的写部门。
 * limit：一共最多列几个（多的去群信息 / 管理频道页看），每组按顺序截
 */
export function MemberGroups({ conversation: c, members, limit, onOpen }: {
  conversation: Conversation
  members: MemberMap
  limit: number
  onOpen: (userId: string) => void
}) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const statusOf = useStatusOf()
  const lastSeenOf = useLastSeenTexts()
  const team = useMembers(c.teamId ?? '', c.teamId !== null)

  // 名单还在加载时先不列，免得闪一下「已离开的成员」
  if (members.loaded === false) return null

  const teamAdmins = new Set((c.teamId ? team.data : undefined)?.filter((m) => m.role === 'admin').map((m) => m.userId) ?? [])
  const groupOf = (id: string): GroupKey => {
    if (c.type === 'channel') return teamAdmins.has(id) ? 'leads' : 'members'
    if (c.ownerId === id) return 'owner'
    if ((c.adminIds ?? []).includes(id)) return 'admins'
    return 'members'
  }
  const order: GroupKey[] = c.type === 'channel' ? ['leads', 'members'] : ['owner', 'admins', 'members']
  const name = (id: string) => displayName(members, id, t)
  let left = limit
  const groups = order
    .map((key) => {
      const all = c.memberIds
        .filter((id) => groupOf(id) === key)
        .sort((a, b) => RANK[statusOf(a)] - RANK[statusOf(b)] || name(a).localeCompare(name(b)))
      const ids = all.slice(0, Math.max(left, 0))
      left -= ids.length
      return { key, total: all.length, ids }
    })
    .filter((g) => g.ids.length > 0)

  return (
    <div className="member-groups">
      {groups.map((g) => (
        <section key={g.key} className="members-group" aria-label={t(`membersColumn.${g.key}`)}>
          <h4 className="members-group-title">
            {t(`membersColumn.${g.key}`)} — {g.total}
          </h4>
          <ul className="members-list">
            {g.ids.map((id) => {
              const status = statusOf(id)
              const person = members.get(id)
              const dept = departmentLabel(person?.department, i18n.language)
              const sub = status !== 'online' ? (person?.active !== false && id !== me.id && lastSeenOf(id)) || presenceLabel(status, t) : dept
              return (
                <li key={id}>
                  <button
                    type="button"
                    className={`members-row${status === 'offline' ? ' is-offline' : ''}`}
                    onClick={() => onOpen(id)}
                  >
                    <span className="convo-avatar">
                      <Avatar name={name(id)} seed={id} size={32} src={person?.avatarUrl ?? null} />
                      <span className={presenceDotClass(status)} aria-hidden="true" />
                    </span>
                    <span className="members-row-text">
                      <span className="name-clip">{id === me.id ? t('details.you', { name: name(id) }) : name(id)}</span>
                      {sub && <span className="members-row-status name-clip">{sub}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
