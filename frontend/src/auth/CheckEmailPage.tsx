import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'
import { resendVerification } from '../api/account'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { MailIcon } from '../ui/icons'
import { AuthLayout, PanelHeading } from './AuthLayout'

const COOLDOWN = 60

export function CheckEmailPage() {
  const { t } = useTranslation()
  const email = (useLocation().state as { email?: string } | null)?.email
  const [wait, setWait] = useState(COOLDOWN)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  return (
    <AuthLayout>
      <div className="panel-icon">
        <MailIcon />
      </div>
      <PanelHeading
        title={t('auth.checkEmail.title')}
        subtitle={email ? t('auth.checkEmail.body', { email }) : t('auth.checkEmail.bodyNoEmail')}
      />
      <div className="form">
        {sent && (
          <div className="notice notice-ok" role="status">
            {t('auth.checkEmail.resent')}
          </div>
        )}
        <ErrorNotice error={error} />
        {email && (
          <Button
            variant="quiet"
            block
            disabled={wait > 0}
            onClick={async () => {
              setError(null)
              try {
                await resendVerification(email)
                setSent(true)
                setWait(COOLDOWN)
              } catch (e) {
                setError(e)
              }
            }}
          >
            {wait > 0 ? t('auth.checkEmail.resendIn', { seconds: wait }) : t('auth.checkEmail.resend')}
          </Button>
        )}
      </div>
      <p className="panel-switch">
        <Link to="/login">{t('auth.checkEmail.backToLogin')}</Link>
      </p>
    </AuthLayout>
  )
}
