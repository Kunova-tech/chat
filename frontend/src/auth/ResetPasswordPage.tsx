import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { resetPassword } from '../api/account'
import { ApiError } from '../api/client'
import { Button } from '../ui/Button'
import { fieldError } from '../lib/errors'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PasswordField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'
import { passwordProblem } from './passwordRule'

export function ResetPasswordPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const token = useSearchParams()[0].get('token') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const mutation = useMutation({ mutationFn: (p: string) => resetPassword(token, p) })

  const expired = !token || (mutation.error instanceof ApiError && mutation.error.code === 'token_invalid')
  const mismatch = confirm.length > 0 && confirm !== password
  const problem = passwordProblem(password)
  // 开始输第二遍了才提示第一遍哪里不符合，免得一打字就报错
  const ruleError = confirm.length > 0 && problem ? t(`errors.field.${problem}`) : undefined

  if (expired) {
    return (
      <AuthLayout>
        <PanelHeading title={t('auth.reset.failedTitle')} subtitle={t('auth.reset.failedBody')} />
        <Link to="/forgot-password" className="btn btn-primary btn-block">
          {t('auth.reset.requestNew')}
        </Link>
      </AuthLayout>
    )
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    mutation.mutate(password, {
      onSuccess: () => navigate('/login', { replace: true, state: { passwordUpdated: true } }),
    })
  }

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.reset.title')} subtitle={t('auth.reset.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        <ErrorNotice error={mutation.error} />
        <PasswordField
          label={t('auth.newPassword')}
          hint={t('auth.passwordHint')}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError(mutation.error, 'password', t) ?? ruleError}
          autoFocus
        />
        <PasswordField
          label={t('auth.reset.confirm')}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={mismatch ? t('auth.reset.mismatch') : undefined}
        />
        <Button
          type="submit"
          block
          busy={mutation.isPending}
          disabled={problem !== undefined || confirm !== password}
        >
          {t('auth.reset.submit')}
        </Button>
      </form>
    </AuthLayout>
  )
}
