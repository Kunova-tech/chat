import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { resendVerification, useLogin } from '../api/account'
import { ApiError } from '../api/client'
import { safeNext } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PasswordField, TextField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'

export function LoginPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const login = useLogin()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const passwordUpdated = (location.state as { passwordUpdated?: boolean } | null)?.passwordUpdated

  const unverified = login.error instanceof ApiError && login.error.code === 'email_not_verified'

  function submit(e: FormEvent) {
    e.preventDefault()
    login.mutate({ email, password }, { onSuccess: () => navigate(next, { replace: true }) })
  }

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.login.title')} subtitle={t('auth.login.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        {passwordUpdated && !login.error && (
          <div className="notice notice-ok" role="status">
            {t('auth.login.passwordUpdated')}
          </div>
        )}
        <ErrorNotice error={login.error} />
        {unverified && (
          <Button
            type="button"
            variant="text"
            onClick={async () => {
              await resendVerification(email).catch(() => undefined)
              navigate('/check-email', { state: { email } })
            }}
          >
            {t('auth.login.resendVerification')}
          </Button>
        )}
        <TextField
          label={t('auth.email')}
          type="email"
          autoComplete="email"
          placeholder={t('auth.emailPlaceholder')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
        />
        <PasswordField
          label={t('auth.password')}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <div className="form-row-between">
          <span />
          <Link to="/forgot-password">{t('auth.login.forgot')}</Link>
        </div>
        <Button type="submit" block busy={login.isPending} disabled={!email || !password}>
          {t('auth.login.submit')}
        </Button>
      </form>
      <p className="panel-switch">
        {t('auth.login.noAccount')}{' '}
        <Link to={`/register${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`}>
          {t('auth.login.register')}
        </Link>
      </p>
    </AuthLayout>
  )
}
