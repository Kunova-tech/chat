import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useAddMembers, useChangeRole, useMembers, useRemoveMember } from '../api/teams'
import type { Member, Role } from '../api/types'
import { PickColleaguesDialog } from '../chat/PickColleaguesDialog'
import { formatDate } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { UserPlusIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'
import { useCurrentTeam } from './useCurrentTeam'

const ROLES: Role[] = ['admin', 'member']
/** 角色前面的小圆点：负责人紫色，成员绿色 */
const ROLE_DOT: Record<Role, string> = { admin: 'var(--violet)', member: 'var(--ok)' }

/** 团队页的「成员」：大家都能看；公司管理员在这里也能加人、移人、设负责人 */
export function MembersPage() {
  const { t } = useTranslation()
  const team = useCurrentTeam()!
  const me = useMe().data!
  return (
    <div className="page">
      <h1 className="page-title">{t('teams.members.title')}</h1>
      <p className="page-lead">{t('teams.memberCount', { count: team.memberCount })}</p>
      <TeamMembers teamId={team.id} teamName={team.name} manage={me.role === 'superadmin'} />
    </div>
  )
}

/** 一个团队的成员表。manage 为 true（公司管理员）时能加人、移人、改角色。团队页和管理后台都用它 */
export function TeamMembers({ teamId, teamName, manage }: { teamId: string; teamName: string; manage: boolean }) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const members = useMembers(teamId)
  const changeRole = useChangeRole(teamId)
  const remove = useRemoveMember(teamId)
  const add = useAddMembers(teamId)
  const [pending, setPending] = useState<Member | null>(null)
  const [adding, setAdding] = useState(false)
  const [status, setStatus] = useState('')
  const list = members.data ?? []
  // 管理员自己不在这个团队里：多一个「把我加进团队」（选人的名单里没有自己）
  const canJoinMyself = manage && members.isSuccess && !list.some((m) => m.userId === me.id)

  return (
    <>
      {manage && (
        <div className="page-actions">
          {canJoinMyself && (
            <Button
              variant="quiet"
              busy={add.isPending && !adding}
              onClick={() =>
                add.mutate([me.id], { onSuccess: () => setStatus(t('teams.members.addedMyself')) })
              }
            >
              {t('teams.members.addMyself')}
            </Button>
          )}
          <Button
            onClick={() => {
              add.reset()
              setAdding(true)
            }}
          >
            <UserPlusIcon width={16} height={16} />
            {t('teams.members.add')}
          </Button>
        </div>
      )}
      <ErrorNotice error={members.error ?? changeRole.error} />
      <p className="visually-hidden" role="status">
        {status}
      </p>
      {members.isSuccess && list.length === 0 && <p className="page-lead">{t('teams.members.empty')}</p>}

      {list.length > 0 && (
        <table className="rows members-rows">
          <thead>
            <tr>
              <th scope="col">{t('teams.members.name')}</th>
              <th scope="col">{t('teams.members.role')}</th>
              <th scope="col" className="col-date">{t('teams.members.joined')}</th>
              {manage && <th scope="col"><span className="visually-hidden">{t('teams.members.remove')}</span></th>}
            </tr>
          </thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.userId}>
                <td className="member-cell">
                  <span className="row-person">
                    <Avatar name={m.displayName} seed={m.userId} size={32} src={m.avatarUrl} />
                    {/* 邮箱放在名字下面：少一列，窄的地方（管理后台的弹窗、手机）名字也不会被挤成一字一行 */}
                    <span className="member-who">
                      <span className="name-wrap">
                        {m.displayName}
                        {m.userId === me.id && <span className="muted">{t('common.you')}</span>}
                      </span>
                      {m.email && <span className="member-email">{m.email}</span>}
                    </span>
                  </span>
                </td>
                <td>
                  {manage ? (
                    <SelectMenu
                      value={m.role}
                      label={t('teams.members.changeRole', { name: m.displayName })}
                      disabled={changeRole.isPending}
                      options={ROLES.map((r) => ({
                        value: r,
                        label: t(`teams.role.${r}`),
                        hint: t(`teams.members.roleHint.${r}`),
                        dot: ROLE_DOT[r],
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
                {manage && (
                  <td className="col-action">
                    <Button
                      variant="quiet"
                      size="small"
                      onClick={() => {
                        remove.reset()
                        setPending(m)
                      }}
                    >
                      {t('teams.members.remove')}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Dialog
        open={pending !== null}
        title={t('teams.members.removeTitle', { name: pending?.displayName ?? '', team: teamName })}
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
                    setStatus(t('teams.members.removed', { name: pending!.displayName }))
                    setPending(null)
                  },
                })
              }
            >
              {t('teams.members.removeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('teams.members.removeBody')}</p>
        <ErrorNotice error={remove.error} />
      </Dialog>

      {manage && (
        <PickColleaguesDialog
          open={adding}
          title={t('teams.members.addTitle', { team: teamName })}
          lead={t('teams.members.addLead')}
          max={50}
          exclude={new Set(list.map((m) => m.userId))}
          submitLabel={(count) => t('chat.addPeopleSubmit', { count })}
          busy={add.isPending}
          error={add.error}
          onSubmit={(userIds) =>
            add.mutate(userIds, {
              onSuccess: () => {
                setAdding(false)
                setStatus(t('teams.members.added', { count: userIds.length }))
              },
            })
          }
          onClose={() => setAdding(false)}
        />
      )}
    </>
  )
}
