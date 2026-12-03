import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useAcceptPolicy, useLogout, usePolicyVersion } from '../api/account'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { AuthLayout, PanelHeading } from './AuthLayout'

/** 隐私说明改版后，老用户登录要先重新同意 */
export function ConsentPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const policy = usePolicyVersion()
  const accept = useAcceptPolicy()
  const logout = useLogout()
  return (
    <AuthLayout>
      <PanelHeading title={t('auth.consent.title')} subtitle={t('auth.consent.body')} />
      <div className="form">
        <Link to="/privacy" target="_blank" rel="noopener">
          {t('privacy.title')}
        </Link>
        <ErrorNotice error={accept.error} />
        <Button
          block
          busy={accept.isPending}
          disabled={!policy.data}
          onClick={() => accept.mutate(policy.data!.version, { onSuccess: () => navigate('/', { replace: true }) })}
        >
          {t('auth.consent.accept')}
        </Button>
        <Button variant="quiet" block onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login') })}>
          {t('common.signOut')}
        </Button>
      </div>
    </AuthLayout>
  )
}
