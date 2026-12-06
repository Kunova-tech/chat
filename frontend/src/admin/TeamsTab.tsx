import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminTeams, useDeleteTeam, type AdminTeam } from '../api/teams'
import { TeamMembers } from '../teams/MembersPage'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { TeamDialog } from './TeamDialog'

type Pending = { kind: 'create' } | { kind: 'rename' | 'delete' | 'members'; team: AdminTeam }

/**
 * 管理后台的「团队」页：所有团队（名字、成员数、负责人），建团队、改名、删除、管成员。
 * 管理员不用是团队成员也能管，但看不到频道和消息
 */
export function TeamsTab() {
  const { t } = useTranslation()
  const teams = useAdminTeams()
  const [pending, setPending] = useState<Pending | null>(null)
  const close = () => setPending(null)

  return (
    <div>
      <div className="admin-toolbar">
        <Button size="small" onClick={() => setPending({ kind: 'create' })}>
          {t('admin.teams.create')}
        </Button>
      </div>
      <ErrorNotice error={teams.error} />
      {teams.isPending && <p className="empty">{t('common.loading')}</p>}
      {teams.data?.length === 0 && <p className="empty">{t('admin.teams.empty')}</p>}

      {teams.data && teams.data.length > 0 && (
        <table className="rows admin-table">
          <thead>
            <tr>
              <th scope="col">{t('admin.teams.name')}</th>
              <th scope="col">{t('admin.teams.members')}</th>
              <th scope="col">{t('admin.teams.leaders')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('common.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {teams.data.map((team) => {
              const nameId = `team-${team.id}`
              // 按钮上只有「改名」这样几个字，靠 aria-describedby 告诉读屏软件是哪个团队
              const row = { 'aria-describedby': nameId }
              return (
                <tr key={team.id}>
                  <td data-label={t('admin.teams.name')}>
                    <span className="admin-name name-wrap" id={nameId}>
                      {team.name}
                    </span>
                  </td>
                  <td data-label={t('admin.teams.members')}>{team.memberCount}</td>
                  <td data-label={t('admin.teams.leaders')} className={team.leaders.length ? undefined : 'muted'}>
                    {team.leaders.length
                      ? team.leaders.map((l) => l.displayName).join(t('chat.nameSeparator'))
                      : t('admin.teams.noLeader')}
                  </td>
                  <td className="admin-actions">
                    <Button variant="quiet" size="small" {...row} onClick={() => setPending({ kind: 'members', team })}>
                      {t('admin.teams.manageMembers')}
                    </Button>
                    <Button variant="quiet" size="small" {...row} onClick={() => setPending({ kind: 'rename', team })}>
                      {t('admin.teams.rename')}
                    </Button>
                    <Button variant="quiet" size="small" {...row} onClick={() => setPending({ kind: 'delete', team })}>
                      {t('admin.teams.delete')}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      {pending?.kind === 'create' && <TeamDialog team={null} onClose={close} />}
      {pending?.kind === 'rename' && <TeamDialog team={pending.team} onClose={close} />}
      {pending?.kind === 'delete' && <DeleteTeamDialog team={pending.team} onClose={close} />}
      {pending?.kind === 'members' && (
        <Dialog
          open
          wide
          title={t('admin.teams.membersTitle', { name: pending.team.name })}
          onClose={close}
          actions={
            <Button variant="quiet" onClick={close}>
              {t('common.close')}
            </Button>
          }
        >
          <TeamMembers teamId={pending.team.id} teamName={pending.team.name} manage />
        </Dialog>
      )}
    </div>
  )
}

/** 删团队要先输入团队名：频道、频道消息和文件都会删掉，不能恢复（私聊和小群不受影响） */
function DeleteTeamDialog({ team, onClose }: { team: AdminTeam; onClose: () => void }) {
  const { t } = useTranslation()
  const remove = useDeleteTeam()
  const [typed, setTyped] = useState('')
  const matches = typed.trim() === team.name
  return (
    <Dialog
      open
      title={t('admin.teams.deleteTitle', { name: team.name })}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={!matches}
            busy={remove.isPending}
            onClick={() => remove.mutate(team.id, { onSuccess: onClose })}
          >
            {t('admin.teams.deleteConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('admin.teams.deleteBody', { count: team.memberCount })}</p>
      <TextField
        label={t('admin.teams.deleteType', { name: team.name })}
        value={typed}
        autoComplete="off"
        autoFocus
        onChange={(e) => setTyped(e.target.value)}
      />
      <ErrorNotice error={remove.error} />
    </Dialog>
  )
}
