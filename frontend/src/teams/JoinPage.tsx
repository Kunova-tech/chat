import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useAcceptInvite, useInvitePreview } from '../api/teams'
import { AuthLayout, PanelHeading } from '../auth/AuthLayout'
import { teamInitials } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'

/** 打开邀请链接看到的页面。没登录也能看到是哪个团队、谁邀请的。 */
export function JoinPage() {
  const { t } = useTranslation()
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const me = useMe()
  const preview = useInvitePreview(token)
  const accept = useAcceptInvite()
  const here = `/invite/${token}`

  if (preview.isPending || me.isPending) {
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
        {me.data ? (
          <Button
            block
            busy={accept.isPending}
            onClick={() => accept.mutate(token, { onSuccess: (team) => navigate(`/t/${team.id}`, { replace: true }) })}
          >
            {t('teams.join.accept', { team: invite.teamName })}
          </Button>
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
    </AuthLayout>
  )
}
