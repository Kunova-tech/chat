import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { DeleteTeamDialog } from '../admin/DeleteTeamDialog'
import { useAdminTeams, useRenameTeam, useTeams, type AdminTeam } from '../api/teams'
import { FullPageLoading } from '../app/FullPageLoading'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowLeftIcon, PencilIcon } from '../ui/icons'
import { TeamMembers } from './MembersPage'
import { TeamIconPicker } from './TeamIconPicker'
import '../styles/admin.css'
import { TeamDriveQuotaSection } from '../admin/DriveQuotaSection'

/**
 * 管理团队（/t/:teamId/manage，只有管理员，路由上由 RequireSuperadmin 挡住）：
 * 顶部是团队名（铅笔点了原地改名），下面两张卡片：成员（设负责人、移出团队；加人在频道里）、删除团队。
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
        <Link to="/admin?tab=teams" className="manage-back" data-app-back>
          <ArrowLeftIcon width={16} height={16} aria-hidden="true" />
          {t('teams.manageTeam.backAdmin')}
        </Link>
      </div>
    )
  }

  const isMember = mine.data?.some((x) => x.id === team.id) ?? false

  return (
    <div className="page manage-page">
      <Link to={isMember ? `/t/${team.id}` : '/admin?tab=teams'} className="manage-back" data-app-back>
        <ArrowLeftIcon width={16} height={16} aria-hidden="true" />
        {isMember ? t('teams.manageTeam.back') : t('teams.manageTeam.backAdmin')}
      </Link>
      <div className="manage-head">
        {/* 点方块换团队图标（logo） */}
        <TeamIconPicker team={team} />
        <div className="manage-head-text">
          <TeamNameHeading team={team} />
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
      <div className="manage-card">
        <TeamDriveQuotaSection teamId={team.id} />
      </div>
      <DeleteTeamCard team={team} onRemoving={() => setRemoving(team)} onDeleted={() => navigate('/teams', { replace: true })} />
    </div>
  )
}

/**
 * 顶部的团队名：旁边一支铅笔，点了在原地变成输入框（回车或「保存」存，Esc 或「取消」不改）。
 * 改名不再单独一张卡片：名字本来就写在顶部
 */
function TeamNameHeading({ team }: { team: AdminTeam }) {
  const { t } = useTranslation()
  const rename = useRenameTeam()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(team.name)
  const [saved, setSaved] = useState(false)
  const pencil = useRef<HTMLButtonElement>(null)
  const value = name.trim()
  const nameError = fieldError(rename.error, 'name', t)

  const stop = () => {
    rename.reset()
    setName(team.name)
    setEditing(false)
    // 焦点回到铅笔，键盘用户不会丢了位置
    requestAnimationFrame(() => pencil.current?.focus())
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!value) return
    if (value === team.name) return stop()
    rename.mutate(
      { teamId: team.id, name: value },
      {
        onSuccess: () => {
          setSaved(true)
          setEditing(false)
          requestAnimationFrame(() => pencil.current?.focus())
        },
      },
    )
  }

  if (editing) {
    return (
      <form className="manage-rename" onSubmit={submit} noValidate>
        <h1 className="visually-hidden">{team.name}</h1>
        <input
          className="input manage-name-input"
          value={name}
          maxLength={80}
          required
          autoFocus
          autoComplete="off"
          aria-label={t('admin.teams.name')}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? 'manage-name-error' : undefined}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              stop()
            }
          }}
        />
        <Button type="submit" size="small" busy={rename.isPending} disabled={!value}>
          {t('admin.teams.save')}
        </Button>
        <Button type="button" size="small" variant="quiet" onClick={stop}>
          {t('common.cancel')}
        </Button>
        {nameError && (
          <p id="manage-name-error" className="field-error manage-rename-error">
            {nameError}
          </p>
        )}
        {!nameError && rename.error ? <ErrorNotice error={rename.error} /> : null}
      </form>
    )
  }

  return (
    <div className="manage-title-row">
      <h1 className="manage-title name-wrap">{team.name}</h1>
      <button
        ref={pencil}
        type="button"
        className="manage-rename-button"
        aria-label={t('teams.manageTeam.rename')}
        title={t('teams.manageTeam.rename')}
        onClick={() => {
          setName(team.name)
          setSaved(false)
          setEditing(true)
        }}
      >
        <PencilIcon width={16} height={16} />
      </button>
      {saved && (
        <span className="manage-saved" role="status">
          {t('teams.manageTeam.saved')}
        </span>
      )}
    </div>
  )
}

/** 最下面的删除团队：红边卡片，红字描边按钮 */
function DeleteTeamCard({ team, onRemoving, onDeleted }: { team: AdminTeam; onRemoving: () => void; onDeleted: () => void }) {
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState(false)
  return (
    <>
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
