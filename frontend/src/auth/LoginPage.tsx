import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useLogin } from '../api/account'
import { finishSignOut, useSignOutPending } from '../api/signOut'
import { safeNext } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PasswordField, TextField } from '../ui/Field'
import { LockIcon, MailIcon } from '../ui/icons'
import { AuthLayout, PanelHeading } from './AuthLayout'

/** 上次退出服务器还没确认时，隔多久再告诉它一次 */
const SIGN_OUT_RETRY_MS = 5_000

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

  const signOutPending = useSignOutPending((s) => s.pending)
  useEffect(() => {
    if (!signOutPending) return
    const retry = () => void finishSignOut()
    const timer = setInterval(retry, SIGN_OUT_RETRY_MS)
    window.addEventListener('online', retry)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', retry)
    }
  }, [signOutPending])

  function submit(e: FormEvent) {
    e.preventDefault()
    login.mutate({ email: email.trim(), password }, { onSuccess: () => navigate(next, { replace: true }) })
  }

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.login.title')} subtitle={t('auth.login.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        {signOutPending && (
          <div className="notice notice-error" role="alert">
            {t('auth.login.signOutPending')}
          </div>
        )}
        {passwordUpdated && !login.error && (
          <div className="notice notice-ok" role="status">
            {t('auth.login.passwordUpdated')}
          </div>
        )}
        <ErrorNotice error={login.error} />
        <TextField
          label={t('auth.email')}
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('auth.emailPlaceholder')}
          icon={<MailIcon />}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
        />
        <PasswordField
          label={t('auth.password')}
          autoComplete="current-password"
          placeholder={t('auth.login.passwordPlaceholder')}
          icon={<LockIcon />}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <div className="form-row-between">
          <span />
          <Link to="/forgot-password">{t('auth.login.forgot')}</Link>
        </div>
        <Button type="submit" block busy={login.isPending} disabled={!email.trim() || !password}>
          {t('auth.login.submit')}
        </Button>
      </form>
      <p className="panel-switch">{t('auth.login.noAccount')}</p>
    </AuthLayout>
  )
}
