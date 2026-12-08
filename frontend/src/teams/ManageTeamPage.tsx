import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { DeleteTeamDialog } from '../admin/DeleteTeamDialog'
import { useAdminTeams, useRenameTeam, useTeams, type AdminTeam } from '../api/teams'
import { FullPageLoading } from '../app/FullPageLoading'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { fieldError } from '../lib/errors'
import { teamInitials } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { ArrowLeftIcon } from '../ui/icons'
import { TeamMembers } from './MembersPage'
import '../styles/admin.css'

const TABS = ['members', 'settings'] as const
type Tab = (typeof TABS)[number]

/**
 * 管理团队（/t/:teamId/manage，只有管理员，路由上由 RequireSuperadmin 挡住）：
 * 「成员」加人、移人、设负责人；「设置」改名、删除团队。分页记在地址里（?tab=settings）。
 * 管理员不一定是这个团队的成员，所以这一页不走 TeamGate，团队从管理员的团队列表里按 id 找
 */
export function ManageTeamPage() {
  const { t } = useTranslation()
  const { teamId = '' } = useParams()
  const [params] = useSearchParams()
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
  const asked = params.get('tab')
  const tab: Tab = TABS.find((x) => x === asked) ?? 'members'
  const leaders = team.leaders.length
    ? team.leaders.map((l) => l.displayName).join(t('chat.nameSeparator'))
    : t('admin.teams.noLeader')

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
          {/* 手机上顶部栏已经写了「管理团队」，标题只留团队名，不重复 */}
          <h1 className="page-title name-wrap">{mobile ? team.name : t('teams.manageTeam.heading', { name: team.name })}</h1>
          <p className="manage-meta">
            {t('teams.memberCount', { count: team.memberCount })}
            <span aria-hidden="true"> · </span>
            {t('teams.manageTeam.leaders', { names: leaders })}
          </p>
        </div>
      </div>

      <div className="admin-tabs" role="tablist" aria-label={t('teams.manageTeam.tabs')}>
        {TABS.map((x) => (
          <Link
            key={x}
            to={x === 'members' ? `/t/${team.id}/manage` : `/t/${team.id}/manage?tab=${x}`}
            role="tab"
            id={`manage-tab-${x}`}
            aria-selected={tab === x}
            aria-controls="manage-panel"
            replace
          >
            {t(`teams.manageTeam.tab.${x}`)}
          </Link>
        ))}
      </div>
      <div id="manage-panel" role="tabpanel" aria-labelledby={`manage-tab-${tab}`}>
        {tab === 'members' ? (
          <TeamMembers teamId={team.id} teamName={team.name} manage />
        ) : (
          <SettingsTab team={team} onRemoving={() => setRemoving(team)} onDeleted={() => navigate('/teams', { replace: true })} />
        )}
      </div>
    </div>
  )
}

/** 「设置」：改名，和最下面的删除团队 */
function SettingsTab({ team, onRemoving, onDeleted }: { team: AdminTeam; onRemoving: () => void; onDeleted: () => void }) {
  const { t } = useTranslation()
  const rename = useRenameTeam()
  const [name, setName] = useState(team.name)
  const [saved, setSaved] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const value = name.trim()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!value || value === team.name) return
    setSaved(false)
    rename.mutate({ teamId: team.id, name: value }, { onSuccess: () => setSaved(true) })
  }

  return (
    <div className="manage-settings">
      <form className="admin-form manage-rename" onSubmit={submit} noValidate>
        <TextField
          label={t('admin.teams.name')}
          value={name}
          maxLength={80}
          required
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value)
            setSaved(false)
          }}
          error={fieldError(rename.error, 'name', t)}
        />
        {!fieldError(rename.error, 'name', t) && <ErrorNotice error={rename.error} />}
        <div className="manage-rename-actions">
          <Button type="submit" busy={rename.isPending} disabled={!value || value === team.name}>
            {t('admin.teams.save')}
          </Button>
          {saved && (
            <span className="manage-saved" role="status">
              {t('teams.manageTeam.saved')}
            </span>
          )}
        </div>
      </form>

      <section className="manage-danger" aria-labelledby="manage-danger-title">
        <h2 id="manage-danger-title" className="manage-danger-title">
          {t('teams.manageTeam.dangerTitle')}
        </h2>
        <p className="manage-danger-text">{t('teams.manageTeam.dangerBody')}</p>
        <Button variant="danger" onClick={() => setDeleting(true)}>
          {t('admin.teams.deleteConfirm')}
        </Button>
      </section>

      {deleting && (
        <DeleteTeamDialog team={team} onClose={() => setDeleting(false)} onStart={onRemoving} onDeleted={onDeleted} />
      )}
    </div>
  )
}
