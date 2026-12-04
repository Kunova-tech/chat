import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useDesktopDownload } from '../desktop/download'
import { DownloadIcon } from '../ui/icons'
import { Logo } from '../ui/Logo'
import { LanguageSwitch, ThemeToggle } from '../ui/Preferences'
import { ConversationPreview } from './ConversationPreview'
import '../styles/auth.css'

const YEAR = new Date().getFullYear()

/** 登录、注册、找回密码等页面共用：左边是一段话和对话示例，右边是表单面板。 */
export function AuthLayout({ children, topAction }: { children: ReactNode; topAction?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="auth">
      <header className="auth-top">
        <Link to="/" className="auth-home" aria-label={t('app.name')}>
          <Logo />
        </Link>
        <div className="auth-prefs">
          {topAction}
          <ThemeToggle />
          <LanguageSwitch />
        </div>
      </header>
      <section className="auth-story">
        <h1 className="auth-headline">{t('auth.headline')}</h1>
        <p className="auth-tagline">{t('auth.tagline')}</p>
        <DesktopDownload />
        <ConversationPreview />
      </section>
      <main className="auth-panel">{children}</main>
      <footer className="auth-foot">
        <span>© {YEAR} Chat</span>
        <Link to="/privacy">{t('privacy.title')}</Link>
      </footer>
    </div>
  )
}

/** 左边标语下面的「下载 Windows 桌面版」：只在 Windows 电脑的浏览器里、服务器上有安装包时出现 */
function DesktopDownload() {
  const { t } = useTranslation()
  const download = useDesktopDownload()
  if (!download) return null
  return (
    <a className="auth-download" href={download.url} download>
      <span className="auth-download-icon" aria-hidden="true">
        <DownloadIcon />
      </span>
      <span>
        <span className="auth-download-title">{t('desktop.download')}</span>
        <span className="auth-download-meta">{t('desktop.downloadMeta', { version: download.version })}</span>
      </span>
    </a>
  )
}

/** 面板里的标题和一句说明 */
export function PanelHeading({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <div className="panel-heading">
      <h2 className="panel-title">{title}</h2>
      {subtitle && <p className="panel-subtitle">{subtitle}</p>}
    </div>
  )
}
