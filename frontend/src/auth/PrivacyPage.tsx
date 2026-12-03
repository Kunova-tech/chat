import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { usePolicyVersion } from '../api/account'
import { Logo } from '../ui/Logo'
import '../styles/auth.css'

export function PrivacyPage() {
  const { t } = useTranslation()
  const policy = usePolicyVersion()
  const sections = t('privacy.sections', { returnObjects: true }) as { heading: string; body: string }[]
  return (
    <div className="privacy">
      <Link to="/" className="auth-home">
        <Logo />
      </Link>
      <article>
        <h1>{t('privacy.title')}</h1>
        {policy.data && <p className="muted">{t('privacy.updated', { version: policy.data.version })}</p>}
        {sections.map((s) => (
          <section key={s.heading}>
            <h2>{s.heading}</h2>
            <p>{s.body}</p>
          </section>
        ))}
      </article>
    </div>
  )
}
