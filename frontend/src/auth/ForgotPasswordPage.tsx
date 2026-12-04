import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { forgotPassword } from '../api/account'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { MailIcon } from '../ui/icons'
import { AuthLayout, PanelHeading } from './AuthLayout'

export function ForgotPasswordPage() {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const mutation = useMutation({ mutationFn: forgotPassword })

  function submit(e: FormEvent) {
    e.preventDefault()
    mutation.mutate(username)
  }

  if (mutation.isSuccess) {
    return (
      <AuthLayout>
        <div className="panel-icon">
          <MailIcon />
        </div>
        <PanelHeading title={t('auth.forgot.sentTitle')} subtitle={t('auth.forgot.sentBody')} />
        <p className="panel-switch">
          <Link to="/login">{t('auth.forgot.backToLogin')}</Link>
        </p>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.forgot.title')} subtitle={t('auth.forgot.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        <ErrorNotice error={mutation.error} />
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
        <Button type="submit" block busy={mutation.isPending} disabled={!username.trim()}>
          {t('auth.forgot.submit')}
        </Button>
      </form>
      <p className="panel-switch">
        <Link to="/login">{t('auth.forgot.backToLogin')}</Link>
      </p>
    </AuthLayout>
  )
}
