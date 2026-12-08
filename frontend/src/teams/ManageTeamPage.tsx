import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { DeleteTeamDialog } from '../admin/DeleteTeamDialog'
import { useAdminTeams, useRenameTeam, useTeams, type AdminTeam } from '../api/teams'
import { FullPageLoading } from '../app/FullPageLoading'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { fieldError } from '../lib/errors'
import { teamInitials } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowLeftIcon } from '../ui/icons'
import { TeamMembers } from './MembersPage'
import '../styles/admin.css'

/**
 * 管理团队（/t/:teamId/manage，只有管理员，路由上由 RequireSuperadmin 挡住）：
 * 一页三张卡片：成员（设负责人、移出团队；加人在频道里）、团队名、删除团队。
 * 管理员不一定是这个团队的成员，所以这一页不走 TeamGate，团队从管理员的团队列表里按 id 找
 */
export function ManageTeamPage() {
  const { t } = useTranslation()
  const { teamId = '' } = useParams()
  const admin = useAdminTeams()
  const mine = useTeams()
  const found = admin.data?.find((x) => x.id === teamId)
  // 点了删除以后列表会先刷新、团队先消失，再跳走：这一小段时间还显示删之前的样子，不要闪一下「找不到」
  const [removing, setRemoving] = useState<AdminTeam | null>(null)
  const team = found ?? removing ?? undefined
  const navigate = useNavigate()
  const mobile = useMobileShell()

  if (admin.isPending) return <FullPageLoading />
  if (!team) {
    return (
      <div className="page manage-page">
        <h1 className="page-title">{t('teams.manageTeam.missingTitle')}</h1>
        <ErrorNotice error={admin.error} />
        <p className="page-lead">{t('teams.manageTeam.missing')}</p>
        <Link to="/admin?tab=teams" className="manage-back">
          <ArrowLeftIcon width={16} height={16} aria-hidden="true" />
          {t('teams.manageTeam.backAdmin')}
        </Link>
      </div>
    )
  }

  const isMember = mine.data?.some((x) => x.id === team.id) ?? false

  return (
    <div className="page manage-page">
      <Link to={isMember ? `/t/${team.id}` : '/admin?tab=teams'} className="manage-back">
        <ArrowLeftIcon width={16} height={16} aria-hidden="true" />
        {isMember ? t('teams.manageTeam.back') : t('teams.manageTeam.backAdmin')}
      </Link>
      <div className="manage-head">
        <span className="manage-tile" aria-hidden="true">
          {teamInitials(team.name)}
        </span>
        <div className="manage-head-text">
          <h1 className="manage-title name-wrap">{team.name}</h1>
          <p className="manage-meta">
            {/* 手机上顶部栏已经写了「管理团队」，这里不重复 */}
            {!mobile && (
              <>
                {t('teams.manageTeam.kicker')}
                <span aria-hidden="true"> · </span>
              </>
            )}
            {t('teams.memberCount', { count: team.memberCount })}
            <span aria-hidden="true"> · </span>
            {team.leaders.length
              ? t('teams.manageTeam.leaderCount', { count: team.leaders.length })
              : t('admin.teams.noLeader')}
          </p>
        </div>
      </div>

      <TeamMembers teamId={team.id} teamName={team.name} manage title={t('teams.manageTeam.membersTitle')} />
      <TeamSettings team={team} onRemoving={() => setRemoving(team)} onDeleted={() => navigate('/teams', { replace: true })} />
    </div>
  )
}

/** 团队名一张卡片（说明在左，输入框和保存在右），删除团队一张红边卡片 */
function TeamSettings({ team, onRemoving, onDeleted }: { team: AdminTeam; onRemoving: () => void; onDeleted: () => void }) {
  const { t } = useTranslation()
  const rename = useRenameTeam()
  const [name, setName] = useState(team.name)
  const [saved, setSaved] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const value = name.trim()
  const nameError = fieldError(rename.error, 'name', t)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!value || value === team.name) return
    setSaved(false)
    rename.mutate({ teamId: team.id, name: value }, { onSuccess: () => setSaved(true) })
  }

  return (
    <>
      <section className="manage-card">
        <form className="manage-row" onSubmit={submit} noValidate>
          <div className="manage-row-text">
            <h2 id="manage-name-title" className="manage-card-title">
              <label htmlFor="manage-name">{t('admin.teams.name')}</label>
            </h2>
            <p className="manage-card-hint">{t('teams.manageTeam.nameHint')}</p>
          </div>
          <div className="manage-row-control">
            <input
              id="manage-name"
              className="input manage-name-input"
              value={name}
              maxLength={80}
              required
              autoComplete="off"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? 'manage-name-error' : undefined}
              onChange={(e) => {
                setName(e.target.value)
                setSaved(false)
              }}
            />
            <Button type="submit" busy={rename.isPending} disabled={!value || value === team.name}>
              {t('admin.teams.save')}
            </Button>
          </div>
        </form>
        {nameError && (
          <p id="manage-name-error" className="field-error manage-card-foot">
            {nameError}
          </p>
        )}
        {!nameError && rename.error ? <ErrorNotice error={rename.error} /> : null}
        {saved && (
          <p className="manage-saved manage-card-foot" role="status">
            {t('teams.manageTeam.saved')}
          </p>
        )}
      </section>

      <section className="manage-card manage-danger" aria-labelledby="manage-danger-title">
        <div className="manage-row">
          <div className="manage-row-text">
            <h2 id="manage-danger-title" className="manage-card-title manage-danger-title">
              {t('teams.manageTeam.dangerTitle')}
            </h2>
            <p className="manage-card-hint">{t('teams.manageTeam.dangerBody')}</p>
          </div>
          <Button variant="quiet" className="danger-outline" onClick={() => setDeleting(true)}>
            {t('admin.teams.deleteConfirm')}
          </Button>
        </div>
      </section>

      {deleting && (
        <DeleteTeamDialog team={team} onClose={() => setDeleting(false)} onStart={onRemoving} onDeleted={onDeleted} />
      )}
    </>
  )
}
