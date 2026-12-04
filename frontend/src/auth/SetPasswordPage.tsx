import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { useLogout, useMe, useSetInitialPassword } from '../api/account'
import { ApiError } from '../api/client'
import { safeNext } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PasswordField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'

/** 用管理员发的临时密码登录后的第一站：先设一个自己的密码。服务器在这之前不让做别的事 */
export function SetPasswordPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useMe()
  const [params] = useSearchParams()
  const logout = useLogout()
  const mutation = useSetInitialPassword()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const mismatch = confirm.length > 0 && confirm !== password

  // 设好以后（或者本来就不用设）：「必须改密码」变成假，直接进应用
  if (me.data && !me.data.mustChangePassword) return <Navigate to={safeNext(params.get('next'))} replace />

  function submit(e: FormEvent) {
    e.preventDefault()
    mutation.mutate(password, {
      // 别处已经设过了：重新问一次「你是谁」，页面就会放行
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'password_already_set') void me.refetch()
      },
    })
  }

  const signOut = (
    <Button
      variant="quiet"
      busy={logout.isPending}
      onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
    >
      {t('common.signOut')}
    </Button>
  )

  return (
    <AuthLayout topAction={signOut}>
      <PanelHeading title={t('auth.setPassword.title')} subtitle={t('auth.setPassword.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        <ErrorNotice error={mutation.error} />
        <PasswordField
          label={t('auth.newPassword')}
          hint={t('auth.passwordHint')}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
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
          disabled={password.length < 10 || confirm !== password}
        >
          {t('auth.reset.submit')}
        </Button>
      </form>
    </AuthLayout>
  )
}
