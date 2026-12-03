import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router'
import { resendVerification, useVerifyEmail } from '../api/account'
import { safeNext } from '../lib/format'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Field'
import { AuthLayout, PanelHeading } from './AuthLayout'

export function VerifyEmailPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const verify = useVerifyEmail()
  const started = useRef(false)
  const [email, setEmail] = useState('')

  useEffect(() => {
    // 开发模式下 React 会执行两次 effect；令牌只能用一次，所以只发一次请求
    if (started.current || !token) return
    started.current = true
    verify.mutate(token, {
      onSuccess: () => {
        // 邮件链接里带的优先（可能在另一个浏览器或设备上打开），其次是注册时存在本机的
        const next = safeNext(params.get('next') ?? localStorage.getItem('afterVerify'))
        localStorage.removeItem('afterVerify')
        navigate(next, { replace: true })
      },
    })
  }, [token, verify, navigate, params])

  if (token && !verify.isError) {
    return (
      <AuthLayout>
        <div className="verify-wait" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('auth.verify.verifying')}
        </div>
      </AuthLayout>
    )
  }

  async function resend(e: FormEvent) {
    e.preventDefault()
    await resendVerification(email).catch(() => undefined)
    navigate('/check-email', { state: { email } })
  }

  return (
    <AuthLayout>
      <PanelHeading title={t('auth.verify.failedTitle')} subtitle={t('auth.verify.failedBody')} />
      <form className="form" onSubmit={resend}>
        <TextField
          label={t('auth.email')}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Button type="submit" block disabled={!email}>
          {t('auth.verify.resend')}
        </Button>
      </form>
    </AuthLayout>
  )
}
