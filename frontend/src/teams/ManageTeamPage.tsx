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
 * 顶部是团队名（铅笔点了原地改名），下面是成员（加人、设负责人、移出团队）、团队空间、删除团队。
 * 电脑上和频道信息、群信息同一个样子（.group-info-page 那一套）：铺满内容区，上面横幅，左边空间和删除，右边成员；手机上从上往下排。
 * 管理员不一定是这个团队的成员，所以这一页不走 TeamGate，团队从管理员的团队列表里按 id 找。
 * 从团队「⋯ → 管理团队」、新建团队进来，电脑上也留在团队里打开这一页，不跳管理后台（管理后台「团队」页的右边用的是同一份 TeamManageBody）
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
  const back = isMember ? `/t/${team.id}` : '/admin?tab=teams'
  const backLabel = isMember ? t('teams.manageTeam.back') : t('teams.manageTeam.backAdmin')
  const body = (
    <TeamManageBody
      team={team}
      onRemoving={() => setRemoving(team)}
      onDeleted={() => navigate('/teams', { replace: true })}
    />
  )

  if (mobile) {
    return (
      <div className="page manage-page">
        <Link to={back} className="manage-back" data-app-back>
          <ArrowLeftIcon width={16} height={16} aria-hidden="true" />
          {backLabel}
        </Link>
        {body}
      </div>
    )
  }

  return (
    <div className="group-info-page team-manage-page">
      <header className="convo-head">
        <Link
          to={back}
          className="icon-button icon-button-small group-info-back"
          data-app-back
          aria-label={backLabel}
          title={backLabel}
        >
          <ArrowLeftIcon />
        </Link>
        {/* 页面的 h1 是横幅里的团队名，这里只写这一页是什么 */}
        <p className="convo-title">{t('teams.manageTeam.kicker')}</p>
      </header>
      <div className="group-info-scroll">
        <div className="group-info-content">{body}</div>
      </div>
    </div>
  )
}

/**
 * 一个团队的管理内容：图标、团队名（铅笔原地改名）、人数和负责人，成员、空间、删除团队。
 * 管理团队页（ManageTeamPage）和电脑上管理后台「团队」页的右边（inline，标题用 h2）共用
 */
export function TeamManageBody({
  team,
  onRemoving,
  onDeleted,
  inline = false,
}: {
  team: AdminTeam
  onRemoving: () => void
  onDeleted: () => void
  inline?: boolean
}) {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  // 电脑上的整页：空间排在成员前面（在左栏），和频道、群信息页一样；手机和管理后台的弹窗里成员在前
  const wholePage = !mobile && !inline
  const space = (
    <div className="manage-card">
      <TeamDriveQuotaSection teamId={team.id} />
    </div>
  )
  return (
    <>
      <div className="manage-head">
        {/* 点方块换团队图标（logo） */}
        <TeamIconPicker team={team} />
        <div className="manage-head-text">
          <TeamNameHeading team={team} inline={inline} />
          <p className="manage-meta">
            {t('teams.memberCount', { count: team.memberCount })}
            <span aria-hidden="true"> · </span>
            {team.leaders.length
              ? t('teams.manageTeam.leaderCount', { count: team.leaders.length })
              : t('admin.teams.noLeader')}
          </p>
        </div>
      </div>

      {wholePage && space}
      <TeamMembers teamId={team.id} teamName={team.name} manage title={t('teams.manageTeam.membersTitle')} />
      {!wholePage && space}
      <DeleteTeamCard team={team} onRemoving={onRemoving} onDeleted={onDeleted} />
    </>
  )
}

/**
 * 顶部的团队名：旁边一支铅笔，点了在原地变成输入框（回车或「保存」存，Esc 或「取消」不改）。
 * 改名不再单独一张卡片：名字本来就写在顶部
 */
function TeamNameHeading({ team, inline }: { team: AdminTeam; inline: boolean }) {
  // 管理后台里页面已经有 h1（「管理后台」），团队名用 h2
  const Heading = inline ? 'h2' : 'h1'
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
        <Heading className="visually-hidden">{team.name}</Heading>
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
      <Heading className="manage-title name-wrap">{team.name}</Heading>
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
