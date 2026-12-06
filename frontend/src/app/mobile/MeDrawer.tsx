import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useLogout, useMe } from '../../api/account'
import type { Lang } from '../../i18n'
import { Avatar } from '../../ui/Avatar'
import { BellIcon, GlobeIcon, LogOutIcon, MoonIcon, ShieldIcon, SunIcon } from '../../ui/icons'
import { LANGS, useChooseLanguage, useToggleTheme } from '../../ui/usePreferences'
import { Sheet } from '../../ui/Sheet'

/**
 * 点左上角头像出来的菜单（照 Teams）：电脑版竖栏底部那些按钮都在这里——
 * 个人资料、通知、深浅色、语言、管理后台（只有管理员）、退出登录
 */
export function MeDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const logout = useLogout()
  const navigate = useNavigate()
  const { theme, toggle } = useToggleTheme()
  const chooseLanguage = useChooseLanguage()
  const lang: Lang = i18n.language === 'en' ? 'en' : 'zh'

  return (
    <Sheet open={open} onClose={onClose} side="left" label={t('mobile.me.title')}>
      {me && (
        <div className="me-card">
          <Avatar name={me.displayName} seed={me.id} size={44} src={me.avatarUrl} />
          <div className="me-card-text">
            <p className="me-card-name name-clip">{me.displayName}</p>
            <p className="me-card-email name-clip">{me.email}</p>
          </div>
        </div>
      )}
      <nav className="me-list" aria-label={t('mobile.me.title')}>
        <Link to="/profile" className="me-row" onClick={onClose}>
          {me && <Avatar name={me.displayName} seed={me.id} size={22} src={me.avatarUrl} />}
          {t('mobile.me.profile')}
        </Link>
        <Link to="/profile#notifications" className="me-row" onClick={onClose}>
          <BellIcon />
          {t('mobile.me.notifications')}
        </Link>
        <button type="button" className="me-row" onClick={toggle}>
          {theme === 'dark' ? <MoonIcon /> : <SunIcon />}
          {t('mobile.me.theme')}
          <span className="me-row-value">{theme === 'dark' ? t('mobile.me.dark') : t('mobile.me.light')}</span>
        </button>
        <div className="me-row me-row-static">
          <GlobeIcon />
          <span id="me-language">{t('mobile.me.language')}</span>
          <span className="me-langs" role="group" aria-labelledby="me-language">
            {LANGS.map((item) => (
              <button
                key={item.value}
                type="button"
                className="me-lang"
                aria-pressed={lang === item.value}
                onClick={() => chooseLanguage(item.value)}
              >
                {item.label}
              </button>
            ))}
          </span>
        </div>
        {me?.role === 'superadmin' && (
          <Link to="/admin" className="me-row" onClick={onClose}>
            <ShieldIcon />
            {t('mobile.me.admin')}
          </Link>
        )}
        <button
          type="button"
          className="me-row me-row-danger"
          onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
        >
          <LogOutIcon />
          {t('common.signOut')}
        </button>
      </nav>
    </Sheet>
  )
}
