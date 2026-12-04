import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useLogin } from '../api/account'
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
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const passwordUpdated = (location.state as { passwordUpdated?: boolean } | null)?.passwordUpdated

  function submit(e: FormEvent) {
    e.preventDefault()
    login.mutate(
      { username, password },
      {
        onSuccess: (me) => {
          // 第一次登录要先设密码：把要去的地方带过去，设好以后再回来
          const to = me.mustChangePassword
            ? next === '/' ? '/set-password' : `/set-password?next=${encodeURIComponent(next)}`
            : next
          navigate(to, { replace: true })
        },
      },
    )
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
        <TextField
          label={t('auth.username')}
          hint={t('auth.usernameHint')}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('auth.usernamePlaceholder')}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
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
        <Button type="submit" block busy={login.isPending} disabled={!username || !password}>
          {t('auth.login.submit')}
        </Button>
      </form>
      <p className="panel-switch">
        {t('auth.login.noAccount')} <Link to="/join">{t('auth.login.apply')}</Link>
      </p>
    </AuthLayout>
  )
}
