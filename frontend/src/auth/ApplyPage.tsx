import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { usePolicyVersion } from '../api/account'
import { ApiError } from '../api/client'
import { apply, useCompany } from '../api/companies'
import { toLocale } from '../i18n'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'

/** 新人申请加入公司：只填真名和邮箱，不设密码；管理员批准后登录信息发到邮箱 */
export function ApplyPage() {
  const { t, i18n } = useTranslation()
  const { code = '' } = useParams()
  const company = useCompany(code)
  const policy = usePolicyVersion()
  const client = useQueryClient()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [agreed, setAgreed] = useState(false)
  // 提交成功后只在这个组件的状态里留着邮箱，用来显示一句话；不存浏览器、不进地址
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [policyChanged, setPolicyChanged] = useState(false)

  const submitApplication = useMutation({
    mutationFn: (input: { name: string; mail: string; version: string }) =>
      apply(code, {
        displayName: input.name,
        email: input.mail,
        locale: toLocale(i18n.language),
        policyVersion: input.version,
      }),
  })

  const notFound = company.error instanceof ApiError && company.error.status === 404
  if (company.isPending) return <AuthLayout><PanelHeading title={t('common.loading')} /></AuthLayout>
  if (company.isError || !company.data) {
    return (
      <AuthLayout>
        <PanelHeading
          title={notFound ? t('auth.apply.invalidTitle') : t('errors.network')}
          subtitle={notFound ? t('auth.apply.invalidBody') : undefined}
        />
        <p className="panel-switch">
          <Link to="/login">{t('auth.apply.backToLogin')}</Link>
        </p>
      </AuthLayout>
    )
  }

  if (sentTo) {
    return (
      <AuthLayout>
        <PanelHeading title={t('auth.apply.sentTitle')} subtitle={t('auth.apply.sentBody', { email: sentTo })} />
        <Link to="/login">{t('auth.apply.backToLogin')}</Link>
      </AuthLayout>
    )
  }

  const name = displayName.trim()
  const mail = email.trim()

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!policy.data) return
    setPolicyChanged(false)
    submitApplication.mutate(
      { name, mail, version: policy.data.version },
      {
        onSuccess: () => setSentTo(mail),
        onError: (err) => {
          // 隐私说明在填表的时候改版了：重新取最新版本，让用户重新勾选
          if (err instanceof ApiError && err.code === 'policy_outdated') {
            setAgreed(false)
            setPolicyChanged(true)
            void client.invalidateQueries({ queryKey: ['policy'] })
          }
        },
      },
    )
  }

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.apply.title', { company: company.data.name })} subtitle={t('auth.apply.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        {policyChanged ? (
          <div className="notice notice-error" role="alert">
            {t('auth.apply.policyChanged')}
          </div>
        ) : (
          <ErrorNotice error={submitApplication.error} />
        )}
        <TextField
          label={t('auth.apply.name')}
          hint={t('auth.apply.nameHint')}
          autoComplete="name"
          maxLength={80}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={fieldError(submitApplication.error, 'displayName', t)}
          required
          autoFocus
        />
        <TextField
          label={t('auth.apply.email')}
          hint={t('auth.apply.emailHint')}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldError(submitApplication.error, 'email', t)}
          required
        />
        <label className="consent-row">
          <input type="checkbox" checked={agreed} disabled={!policy.data} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            {t('auth.apply.agree')}{' '}
            <Link to="/privacy" target="_blank" rel="noopener">
              {t('privacy.title')}
            </Link>
          </span>
        </label>
        <Button type="submit" block busy={submitApplication.isPending} disabled={!name || !mail || !agreed || !policy.data}>
          {t('auth.apply.submit')}
        </Button>
      </form>
      <p className="panel-switch">
        <Link to="/login">{t('auth.apply.backToLogin')}</Link>
      </p>
    </AuthLayout>
  )
}
