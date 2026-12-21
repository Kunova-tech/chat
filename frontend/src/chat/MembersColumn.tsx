import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { statusOf, usePresence, type PresenceStatus } from '../api/conversations'
import { useMembers } from '../api/teams'
import type { Conversation } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { CloseIcon } from '../ui/icons'
import { setMembersOpen } from './detailsPanelState'
import { displayName, type MemberMap } from './names'
import { PersonCard } from './PersonCard'
import { presenceDotClass, presenceLabel } from './presence'

/** 在线的排前面：在线、忙碌、请勿打扰、马上回来、离开，最后是离线 */
const RANK: Record<PresenceStatus, number> = { online: 0, busy: 1, dnd: 2, brb: 3, away: 4, offline: 5 }

type GroupKey = 'owner' | 'admins' | 'leads' | 'members'

/**
 * 频道、群右边的成员栏（2026-12 照「频道页」草图）：按角色分组，组名后面写人数；
 * 频道分「负责人」（团队里的 admin）和「成员」，群分「群主」「管理员」「成员」。
 * 每组里在线的在前，离线的放最后、颜色淡一点；不是「在线」的写一行状态（忙碌、请勿打扰、离开…）。
 * 点一个人打开资料卡。开关和详情面板共用一个位置（detailsPanelState），一次只开一个。
 */
export function MembersColumn({ conversation: c, members }: { conversation: Conversation; members: MemberMap }) {
  const { t } = useTranslation()
  const me = useMe().data!
  const presence = usePresence().data
  const team = useMembers(c.teamId ?? '', c.teamId !== null)
  const [cardFor, setCardFor] = useState<string | null>(null)

  const teamAdmins = new Set((c.teamId ? team.data : undefined)?.filter((m) => m.role === 'admin').map((m) => m.userId) ?? [])
  const groupOf = (id: string): GroupKey => {
    if (c.type === 'channel') return teamAdmins.has(id) ? 'leads' : 'members'
    if (c.ownerId === id) return 'owner'
    if ((c.adminIds ?? []).includes(id)) return 'admins'
    return 'members'
  }
  const order: GroupKey[] = c.type === 'channel' ? ['leads', 'members'] : ['owner', 'admins', 'members']
  const name = (id: string) => displayName(members, id, t)
  const groups = order
    .map((key) => ({
      key,
      ids: c.memberIds
        .filter((id) => groupOf(id) === key)
        .sort((a, b) => RANK[statusOf(presence, a)] - RANK[statusOf(presence, b)] || name(a).localeCompare(name(b))),
    }))
    .filter((g) => g.ids.length > 0)

  return (
    <aside className="members-column" aria-label={t('membersColumn.title')}>
      <div className="details-head">
        <h2 className="details-heading">{t('membersColumn.title')}</h2>
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t('membersColumn.close')}
          title={t('membersColumn.close')}
          onClick={() => setMembersOpen(false)}
        >
          <CloseIcon />
        </button>
      </div>
      {/* 名单还在加载时先不列，免得闪一下「已离开的成员」 */}
      {members.loaded !== false && groups.map((g) => (
        <section key={g.key} className="members-group" aria-label={t(`membersColumn.${g.key}`)}>
          <h3 className="members-group-title">
            {t(`membersColumn.${g.key}`)} — {g.ids.length}
          </h3>
          <ul className="members-list">
            {g.ids.map((id) => {
              const status = statusOf(presence, id)
              const person = members.get(id)
              return (
                <li key={id}>
                  <button
                    type="button"
                    className={`members-row${status === 'offline' ? ' is-offline' : ''}`}
                    onClick={() => setCardFor(id)}
                  >
                    <span className="convo-avatar">
                      <Avatar name={name(id)} seed={id} size={32} src={person?.avatarUrl ?? null} />
                      <span className={presenceDotClass(status)} aria-hidden="true" />
                    </span>
                    <span className="members-row-text">
                      <span className="name-clip">{id === me.id ? t('details.you', { name: name(id) }) : name(id)}</span>
                      {/* 在线不写，别的写一行状态；读屏也念离线 */}
                      {status !== 'online' && <span className="members-row-status name-clip">{presenceLabel(status, t)}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      <PersonCard userId={cardFor ?? ''} open={cardFor !== null} onClose={() => setCardFor(null)} />
    </aside>
  )
}
