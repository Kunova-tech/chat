import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useDesktopDownload } from '../desktop/download'
import { DownloadButton } from '../desktop/DownloadButton'
import { DownloadAppLink } from '../native/DownloadAppLink'
import { LogoMark } from '../ui/Logo'
import { LanguageSwitch, ThemeToggle } from '../ui/Preferences'
import '../styles/auth.css'

const YEAR = new Date().getFullYear()

/**
 * 登录、找回密码、换密码等页面共用（2026-12 改版草图）：光晕背景正中一张毛玻璃卡片，卡片顶上是紫色的 Chat 图标。
 * 右上角小小的主题、语言开关；卡片下面是下载桌面版、手机 App 的链接和页脚。
 */
export function AuthLayout({ children, topAction }: { children: ReactNode; topAction?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="auth">
      <header className="auth-top">
        <div className="auth-prefs">
          {topAction}
          <ThemeToggle />
          <LanguageSwitch />
        </div>
      </header>
      <main className="auth-panel">
        <Link to="/" className="auth-card-logo" aria-label={t('app.name')}>
          <LogoMark size={26} />
        </Link>
        {children}
      </main>
      <div className="auth-downloads">
        <DesktopDownload />
        <DownloadAppLink className="auth-download" />
      </div>
      <footer className="auth-foot">
        <span>© {YEAR} Chat</span>
        <Link to="/privacy">{t('privacy.title')}</Link>
      </footer>
    </div>
  )
}

/** 卡片下面的「下载 Windows 版」（Mac 上是「下载 Mac 版」）：只在 Windows、Mac 电脑的浏览器里、服务器上有安装包时出现 */
function DesktopDownload() {
  const download = useDesktopDownload()
  if (!download) return null
  return <DownloadButton download={download} className="auth-download" />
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
