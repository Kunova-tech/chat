import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { register, usePolicyVersion } from '../api/account'
import { useMutation } from '@tanstack/react-query'
import { toLocale } from '../i18n'
import { safeNext } from '../lib/format'
import { Button } from '../ui/Button'
import { fieldError } from '../lib/errors'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PasswordField, TextField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'

export function RegisterPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const policy = usePolicyVersion()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [agreed, setAgreed] = useState(false)
  const mutation = useMutation({ mutationFn: register })

  const tooShort = password.length > 0 && password.length < 10

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!policy.data) return
    mutation.mutate(
      {
        email,
        password,
        displayName,
        policyVersion: policy.data.version,
        locale: toLocale(i18n.language),
        // 从邀请链接来注册的：验证邮件里的链接会带上它，换了浏览器或设备打开邮件也能接着加入
        next: next.startsWith('/invite/') ? next : undefined,
      },
      {
        onSuccess: () => {
          // 验证邮件可能在新标签页打开，所以把「验证后去哪」存在本机
          if (next !== '/') localStorage.setItem('afterVerify', next)
          navigate('/check-email', { state: { email } })
        },
      },
    )
  }

  const hasFieldErrors = mutation.error && Object.keys((mutation.error as { fields?: object }).fields ?? {}).length > 0

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.register.title')} subtitle={t('auth.register.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        {!hasFieldErrors && <ErrorNotice error={mutation.error} />}
        <TextField
          label={t('auth.displayName')}
          hint={t('auth.displayNameHint')}
          autoComplete="name"
          maxLength={64}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={fieldError(mutation.error, 'displayName', t)}
          required
          autoFocus
        />
        <TextField
          label={t('auth.email')}
          type="email"
          autoComplete="email"
          placeholder={t('auth.emailPlaceholder')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldError(mutation.error, 'email', t)}
          required
        />
        <PasswordField
          label={t('auth.password')}
          hint={t('auth.passwordHint')}
          autoComplete="new-password"
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError(mutation.error, 'password', t)}
          required
        />
        <label className="check">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            {t('auth.register.consent')}{' '}
            <Link to="/privacy" target="_blank" rel="noopener">
              {t('auth.register.privacyLink')}
            </Link>
          </span>
        </label>
        <Button
          type="submit"
          block
          busy={mutation.isPending}
          disabled={!displayName.trim() || !email || tooShort || !password || !agreed || !policy.data}
        >
          {t('auth.register.submit')}
        </Button>
      </form>
      <p className="panel-switch">
        {t('auth.register.haveAccount')}{' '}
        <Link to={`/login${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`}>
          {t('auth.register.login')}
        </Link>
      </p>
    </AuthLayout>
  )
}
