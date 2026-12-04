import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import { COMPANY_CODE, companyQuery } from '../api/companies'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'

/**
 * 登录页的「申请账号」：先填公司 ID（管理员告诉新人的，比如 kunzz），找到公司再去 /join/{公司ID} 填真名和邮箱。
 * 格式不对在本地就说，不发请求；找不到公司说「没有这个公司 ID」。直接打开 /join/{公司ID} 的链接照样能用
 */
export function FindCompanyPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [code, setCode] = useState('')
  const [formatBad, setFormatBad] = useState(false)
  // 和申请页共用同一份缓存：找到以后申请页不用再问一次
  const lookup = useMutation({ mutationFn: (value: string) => client.fetchQuery(companyQuery(value)) })

  const notFound = lookup.error instanceof ApiError && lookup.error.status === 404
  const fieldMessage = formatBad ? t('auth.findCompany.codeInvalid') : notFound ? t('auth.findCompany.notFound') : undefined

  function submit(e: FormEvent) {
    e.preventDefault()
    const value = code.trim().toLowerCase()
    lookup.reset()
    if (!COMPANY_CODE.test(value)) {
      setFormatBad(true)
      return
    }
    setFormatBad(false)
    lookup.mutate(value, { onSuccess: () => navigate(`/join/${encodeURIComponent(value)}`) })
  }

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.findCompany.title')} subtitle={t('auth.findCompany.subtitle')} />
      <form className="form" onSubmit={submit} noValidate>
        {!notFound && <ErrorNotice error={lookup.error} />}
        {lookup.data && (
          <div className="notice notice-ok" role="status">
            {t('auth.findCompany.found', { company: lookup.data.name })}
          </div>
        )}
        <TextField
          label={t('auth.findCompany.code')}
          hint={t('auth.findCompany.codeHint')}
          error={fieldMessage}
          autoComplete="organization"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={40}
          value={code}
          onChange={(e) => {
            setCode(e.target.value)
            setFormatBad(false)
            if (lookup.isError) lookup.reset()
          }}
          required
          autoFocus
        />
        <Button type="submit" block busy={lookup.isPending} disabled={!code.trim()}>
          {t('auth.findCompany.next')}
        </Button>
      </form>
      <p className="panel-switch">
        <Link to="/login">{t('auth.apply.backToLogin')}</Link>
      </p>
    </AuthLayout>
  )
}
