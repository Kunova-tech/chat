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
import { useCurrentTeam } from './useCurrentTeam'

const ROLES: Role[] = ['admin', 'member', 'guest']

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

  return (
    <div className="page">
      <h1 className="page-title">{t('teams.members.title')}</h1>
      <p className="page-lead">{t('teams.memberCount', { count: team.memberCount })}</p>
      <ErrorNotice error={changeRole.error} />
      <p className="visually-hidden" role="status">
        {status}
      </p>

      <table className="rows">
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
                    <Avatar name={m.displayName} seed={m.userId} size={32} />
                    <span>
                      {m.displayName}
                      {isMe && <span className="muted">{t('common.you')}</span>}
                    </span>
                  </span>
                </td>
                <td className="col-email muted">{m.email ?? ''}</td>
                <td>
                  {isAdmin ? (
                    <select
                      className="select select-inline"
                      value={m.role}
                      aria-label={t('teams.members.changeRole', { name: m.displayName })}
                      disabled={changeRole.isPending}
                      onChange={(e) => {
                        const role = e.target.value as Role
                        changeRole.mutate(
                          { userId: m.userId, role },
                          {
                            onSuccess: () =>
                              setStatus(t('teams.members.roleChanged', { name: m.displayName, role: t(`teams.role.${role}`) })),
                          },
                        )
                      }}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {t(`teams.role.${r}`)}
                        </option>
                      ))}
                    </select>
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
          leaving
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
              {leaving ? t('teams.members.leaveConfirm') : t('teams.members.removeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{leaving ? t('teams.members.leaveBody') : t('teams.members.removeBody')}</p>
        <ErrorNotice error={remove.error} />
      </Dialog>
    </div>
  )
}
