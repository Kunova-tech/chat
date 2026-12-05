import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { useChangeRole, useMembers, useRemoveMember } from '../api/teams'
import type { Member, Role } from '../api/types'
import { formatDate } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SelectMenu } from '../ui/SelectMenu'
import { useCurrentTeam } from './useCurrentTeam'

const ROLES: Role[] = ['admin', 'member', 'guest']
/** 角色前面的小圆点：管理员紫色，成员绿色，访客灰色 */
const ROLE_DOT: Record<Role, string> = { admin: 'var(--violet)', member: 'var(--ok)', guest: 'var(--slate)' }

export function MembersPage() {
  const { t, i18n } = useTranslation()
  const team = useCurrentTeam()!
  const me = useMe().data!
  const navigate = useNavigate()
  const members = useMembers(team.id)
  const changeRole = useChangeRole(team.id)
  const remove = useRemoveMember(team.id)
  const [pending, setPending] = useState<Member | null>(null)
  const [status, setStatus] = useState('')
  const isAdmin = team.role === 'admin'
  const leaving = pending?.userId === me.id
  const list = members.data ?? []
  // 只剩自己：退出就是删除团队。还有别人但自己是唯一的管理员：退出后管理员交给入队最早的成员（没有成员才轮到访客），
  // 和服务器的规则一样；列表本来就按入队时间排
  const alone = leaving && list.length === 1
  const adminCount = list.filter((m) => m.role === 'admin').length
  const lastAdmin = leaving && !alone && pending?.role === 'admin' && adminCount === 1
  const others = list.filter((m) => m.userId !== me.id)
  const successor = lastAdmin ? (others.find((m) => m.role === 'member') ?? others[0]) : undefined

  return (
    <div className="page">
      <h1 className="page-title">{t('teams.members.title')}</h1>
      <p className="page-lead">{t('teams.memberCount', { count: team.memberCount })}</p>
      <ErrorNotice error={changeRole.error} />
      <p className="visually-hidden" role="status">
        {status}
      </p>

      <table className="rows members-rows">
        <thead>
          <tr>
            <th scope="col">{t('teams.members.name')}</th>
            <th scope="col" className="col-email">{t('teams.members.email')}</th>
            <th scope="col">{t('teams.members.role')}</th>
            <th scope="col" className="col-date">{t('teams.members.joined')}</th>
            <th scope="col"><span className="visually-hidden">{t('teams.members.remove')}</span></th>
          </tr>
        </thead>
        <tbody>
          {members.data?.map((m) => {
            const isMe = m.userId === me.id
            return (
              <tr key={m.userId}>
                <td>
                  <span className="row-person">
                    <Avatar name={m.displayName} seed={m.userId} size={32} src={m.avatarUrl} />
                    <span className="name-wrap">
                      {m.displayName}
                      {isMe && <span className="muted">{t('common.you')}</span>}
                    </span>
                  </span>
                </td>
                <td className="col-email muted">{m.email ?? ''}</td>
                <td>
                  {isAdmin ? (
                    <SelectMenu
                      value={m.role}
                      label={t('teams.members.changeRole', { name: m.displayName })}
                      disabled={changeRole.isPending}
                      options={ROLES.map((r) => ({
                        value: r,
                        label: t(`teams.role.${r}`),
                        hint: t(`teams.members.roleHint.${r}`),
                        dot: ROLE_DOT[r],
                        // 自己是唯一的管理员时不能降级，团队至少要有一位管理员（退出团队时会自动交给别人）
                        disabledReason: isMe && m.role === 'admin' && r !== 'admin' && adminCount === 1
                          ? t('teams.members.onlyAdminLocked')
                          : undefined,
                      }))}
                      onChange={(role) =>
                        changeRole.mutate(
                          { userId: m.userId, role },
                          {
                            onSuccess: () =>
                              setStatus(t('teams.members.roleChanged', { name: m.displayName, role: t(`teams.role.${role}`) })),
                          },
                        )
                      }
                    />
                  ) : (
                    <span className={`badge${m.role === 'admin' ? ' badge-admin' : ''}`}>{t(`teams.role.${m.role}`)}</span>
                  )}
                </td>
                <td className="col-date muted">{formatDate(m.joinedAt, i18n.language)}</td>
                <td className="col-action">
                  {(isMe || isAdmin) && (
                    <Button variant="quiet" size="small" onClick={() => { remove.reset(); setPending(m) }}>
                      {isMe ? t('teams.members.leave') : t('teams.members.remove')}
                    </Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <Dialog
        open={pending !== null}
        title={
          alone
            ? t('teams.members.deleteTitle', { name: team.name })
            : leaving
            ? t('teams.members.leaveTitle', { name: team.name })
            : t('teams.members.removeTitle', { name: pending?.displayName ?? '' })
        }
        onClose={() => setPending(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() =>
                remove.mutate(pending!.userId, {
                  onSuccess: () => {
                    setPending(null)
                    if (leaving) navigate('/', { replace: true })
                  },
                })
              }
            >
              {alone ? t('teams.members.deleteConfirm') : leaving ? t('teams.members.leaveConfirm') : t('teams.members.removeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">
          {alone
            ? t('teams.members.deleteBody')
            : successor
              ? t('teams.members.handoverBody', { name: successor.displayName })
              : leaving
                ? t('teams.members.leaveBody')
                : t('teams.members.removeBody')}
        </p>
        <ErrorNotice error={remove.error} />
      </Dialog>
    </div>
  )
}
