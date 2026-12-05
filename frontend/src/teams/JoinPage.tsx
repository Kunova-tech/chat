import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { useLogout, useMe } from '../api/account'
import { ApiError } from '../api/client'
import { useAcceptInvite, useInvitePreview } from '../api/teams'
import { AuthLayout, PanelHeading } from '../auth/AuthLayout'
import { errorMessage } from '../lib/errors'
import { teamInitials } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { isDesktopApp } from '../desktop/bridge'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'

/** 打开邀请链接看到的页面。登录后才能看到是哪个团队、谁邀请的；没登录先去登录页。 */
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

  // 没登录看不了邀请：先去登录，登录完回到这个页面（和 RequireAuth 同一种写法）
  if (!me.isPending && !me.data && !logout.isPending) {
    return <Navigate to={`/login?next=${encodeURIComponent(here)}`} replace />
  }

  // 还没设自己的密码：先去设，设好回到这个邀请
  if (me.data?.mustChangePassword) return <Navigate to={`/set-password?next=${encodeURIComponent(here)}`} replace />

  if (me.isPending || preview.isPending || logout.isPending) {
    return (
      <AuthLayout>
        <div className="verify-wait" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('common.loading')}
        </div>
      </AuthLayout>
    )
  }

  const user = me.data
  if (!user) return null // 上面已经处理过没登录的情况，这里只是让 TypeScript 放心

  if (preview.isError || !preview.data) {
    // 404：链接不存在，或者是别家公司的；410：本公司的链接但已失效。
    // 别的错（连不上服务器、服务器出错）不是链接的问题：照实说，给一个重试
    const code = preview.error instanceof ApiError ? preview.error.code : ''
    const linkProblem = code === 'invite_not_found' || code === 'invite_invalid'
    return (
      <AuthLayout>
        {code === 'invite_not_found' && <PanelHeading title={t('errors.invite_not_found')} />}
        {code === 'invite_invalid' && (
          <PanelHeading title={t('teams.join.invalidTitle')} subtitle={t('errors.invite_invalid')} />
        )}
        {!linkProblem && (
          <>
            <PanelHeading title={errorMessage(preview.error, t)} />
            <Button block busy={preview.isFetching} onClick={() => void preview.refetch()}>
              {t('common.retry')}
            </Button>
          </>
        )}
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
        <Avatar name={invite.teamName} text={teamInitials(invite.teamName)} seed={invite.teamName} size={56} />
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
        {invite.alreadyMember ? (
          <>
            <p className="join-as" role="status">
              {t('teams.join.alreadyMember', { name: user.displayName, email: user.email })}
            </p>
            <Link to={`/t/${invite.teamId}`} className="btn btn-primary btn-block">
              {t('teams.join.openTeam', { team: invite.teamName })}
            </Link>
            <Button variant="quiet" block onClick={switchAccount}>
              {t('teams.join.switchAccount')}
            </Button>
          </>
        ) : (
          <>
            <p className="join-as">{t('teams.join.joiningAs', { name: user.displayName, email: user.email })}</p>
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
