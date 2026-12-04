import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { useLogout, useMe } from '../api/account'
import { useAcceptInvite, useInvitePreview } from '../api/teams'
import { AuthLayout, PanelHeading } from '../auth/AuthLayout'
import { teamInitials } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { isDesktopApp } from '../desktop/bridge'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'

/** 打开邀请链接看到的页面。没登录也能看到是哪个团队、谁邀请的。 */
export function JoinPage() {
  const { t } = useTranslation()
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const me = useMe()
  const logout = useLogout()
  const preview = useInvitePreview(token, me.data?.id ?? null)
  const accept = useAcceptInvite()
  // 换个账号：退出后留在这个页面，用别的账号登录或注册再加入
  const switchAccount = () => logout.mutate(undefined, { onSettled: () => navigate(here, { replace: true }) })
  const here = `/invite/${token}`

  if (preview.isPending || me.isPending || logout.isPending) {
    return (
      <AuthLayout>
        <div className="verify-wait" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('common.loading')}
        </div>
      </AuthLayout>
    )
  }

  if (preview.isError || !preview.data) {
    return (
      <AuthLayout>
        <PanelHeading title={t('teams.join.invalidTitle')} subtitle={t('errors.invite_invalid')} />
        <Link to="/" className="btn btn-quiet btn-block">
          {t('teams.join.goHome')}
        </Link>
      </AuthLayout>
    )
  }

  const invite = preview.data
  return (
    <AuthLayout>
      <div className="join-team">
        <Avatar name={teamInitials(invite.teamName)} seed={invite.teamName} size={56} />
        <div>
          <p className="join-team-name">{invite.teamName}</p>
          <p className="muted small">{t('teams.memberCount', { count: invite.memberCount })}</p>
        </div>
      </div>
      <PanelHeading
        title={t('teams.join.title', { inviter: invite.inviterName })}
        subtitle={t('teams.join.role', { role: t(`teams.role.${invite.role}`) })}
      />
      <div className="form">
        <ErrorNotice error={accept.error} />
        {me.data && invite.alreadyMember ? (
          <>
            <p className="join-as" role="status">
              {t('teams.join.alreadyMember', { name: me.data.displayName, email: me.data.email })}
            </p>
            <Link to={`/t/${invite.teamId}`} className="btn btn-primary btn-block">
              {t('teams.join.openTeam', { team: invite.teamName })}
            </Link>
            <Button variant="quiet" block onClick={switchAccount}>
              {t('teams.join.switchAccount')}
            </Button>
          </>
        ) : me.data ? (
          <>
            <p className="join-as">{t('teams.join.joiningAs', { name: me.data.displayName, email: me.data.email })}</p>
            <Button
              block
              busy={accept.isPending}
              onClick={() => accept.mutate(token, { onSuccess: (team) => navigate(`/t/${team.id}`, { replace: true }) })}
            >
              {t('teams.join.accept', { team: invite.teamName })}
            </Button>
            <Button variant="quiet" block onClick={switchAccount}>
              {t('teams.join.switchAccount')}
            </Button>
          </>
        ) : (
          <>
            <Link to={`/login?next=${encodeURIComponent(here)}`} className="btn btn-primary btn-block">
              {t('teams.join.signInToJoin')}
            </Link>
            <Link to={`/register?next=${encodeURIComponent(here)}`} className="btn btn-quiet btn-block">
              {t('teams.join.registerToJoin')}
            </Link>
          </>
        )}
      </div>
      {/* 装了桌面版的人点一下就在桌面版里打开（chatapp:// 链接，桌面版注册的） */}
      {!isDesktopApp && /^[A-Za-z0-9_-]{16,128}$/.test(token) && (
        <p className="auth-desktop">
          <a href={`chatapp://invite/${token}`}>{t('desktop.openInApp')}</a>
        </p>
      )}
    </AuthLayout>
  )
}
