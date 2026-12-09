import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { checkSetupLink, useSetPasswordWithLink } from '../api/account'
import { ApiError } from '../api/client'
import { errorMessage, fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PasswordField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'
import { passwordProblem } from './passwordRule'

const isInvalidLink = (e: unknown) => e instanceof ApiError && e.status === 410

/** 邮件里「设置密码」链接打开的页面（没有密码的老账号点忘记密码、第一个管理员）：设好密码就直接登录。不需要先登录 */
export function SetPasswordPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const token = useSearchParams()[0].get('token') ?? ''
  const check = useQuery({
    queryKey: ['setup-link', token],
    queryFn: () => checkSetupLink(token),
    enabled: token !== '',
    retry: false,
    staleTime: Infinity,
  })
  const mutation = useSetPasswordWithLink()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const mismatch = confirm.length > 0 && confirm !== password
  const problem = passwordProblem(password)
  // 开始输第二遍了才提示第一遍哪里不符合，免得一打字就报错
  const ruleError = confirm.length > 0 && problem ? t(`errors.field.${problem}`) : undefined

  // 没有 token、链接过期，或者提交时发现在别的标签页已经用掉了
  if (!token || isInvalidLink(check.error) || isInvalidLink(mutation.error)) {
    return (
      <AuthLayout>
        <PanelHeading title={t('auth.setPassword.invalidTitle')} subtitle={t('auth.setPassword.invalidBody')} />
        <Link to="/forgot-password" className="btn btn-primary btn-block">
          {t('auth.setPassword.requestNew')}
        </Link>
      </AuthLayout>
    )
  }

  if (check.isError) {
    // 照实说：429 说几分钟后再试，没连上才说网络（errorMessage 里 network 也是一个错误码）
    return (
      <AuthLayout>
        <PanelHeading title={errorMessage(check.error, t)} />
        <Button block busy={check.isFetching} onClick={() => void check.refetch()}>
          {t('common.retry')}
        </Button>
      </AuthLayout>
    )
  }

  if (check.isPending) {
    return (
      <AuthLayout>
        <PanelHeading title={t('common.loading')} />
      </AuthLayout>
    )
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    // 同意隐私的事交给 RequireAuth：去首页时没同意会被送去同意页
    mutation.mutate({ token, password }, { onSuccess: () => navigate('/', { replace: true }) })
  }

  return (
    <AuthLayout>
      <PanelHeading
        title={t('auth.setPassword.title')}
        subtitle={t('auth.setPassword.subtitle', { name: check.data.displayName })}
      />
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
