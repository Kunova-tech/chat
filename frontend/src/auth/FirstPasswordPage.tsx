import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { useLogout, useMe, useSetInitialPassword } from '../api/account'
import { ApiError } from '../api/client'
import { fieldError } from '../lib/errors'
import { safeNext } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PasswordField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'
import { PasswordChecklist } from './PasswordChecklist'
import { passwordProblem } from './passwordRule'

/**
 * 用管理员发的临时密码登录后的第一站：先换成自己的密码。服务器在这之前不让做别的事（403 password_change_required）。
 * 换好以后 RequireAuth 放行：没同意隐私说明的接着去同意页，不然回到原来要去的地方（?next=）
 */
export function FirstPasswordPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useMe()
  const [params] = useSearchParams()
  const logout = useLogout()
  const mutation = useSetInitialPassword()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const mismatch = confirm.length > 0 && confirm !== password
  const problem = passwordProblem(password)
  // 开始输第二遍了才提示第一遍哪里不符合，免得一打字就报错
  const ruleError = confirm.length > 0 && problem ? t(`errors.field.${problem}`) : undefined

  // 换好了（或者本来就不用换）：直接进应用
  if (me.data && !me.data.mustChangePassword) return <Navigate to={safeNext(params.get('next'))} replace />

  function submit(e: FormEvent) {
    e.preventDefault()
    mutation.mutate(password, {
      // 别处已经换过了：重新问一次「你是谁」，页面就会放行
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'password_already_set') void me.refetch()
      },
    })
  }

  const signOut = (
    <Button
      variant="quiet"
      block
      busy={logout.isPending}
      onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
    >
      {t('common.signOut')}
    </Button>
  )

  return (
    <AuthLayout>
      <PanelHeading
        title={t('auth.firstPassword.title')}
        subtitle={t('auth.firstPassword.subtitle', { name: me.data?.displayName ?? '' })}
      />
      <form className="form" onSubmit={submit} noValidate>
        <ErrorNotice error={mutation.error} />
        <PasswordField
          label={t('auth.newPassword')}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError(mutation.error, 'newPassword', t) ?? ruleError}
          autoFocus
        />
        <PasswordField
          label={t('auth.reset.confirm')}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={mismatch ? t('auth.reset.mismatch') : undefined}
        />
        <PasswordChecklist password={password} confirm={confirm} />
        <Button type="submit" block busy={mutation.isPending} disabled={problem !== undefined || confirm !== password}>
          {t('auth.firstPassword.submit')}
        </Button>
        {signOut}
      </form>
      <p className="panel-foot-note">{t('auth.firstPassword.expires')}</p>
    </AuthLayout>
  )
}
