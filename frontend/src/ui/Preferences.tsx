import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe, useUpdateMe } from '../api/account'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { applyTheme, type Resolved } from '../lib/theme'
import { GlobeIcon, MoonIcon, SunIcon } from './icons'

/** 深浅色切换。登录后也保存到账号，换设备还在。 */
export function ThemeToggle() {
  const { t } = useTranslation()
  const me = useMe()
  const update = useUpdateMe()
  const [theme, setTheme] = useState<Resolved>(
    (document.documentElement.dataset.theme as Resolved | undefined) ?? 'dark',
  )
  const next: Resolved = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={next === 'dark' ? t('common.themeDark') : t('common.themeLight')}
      title={next === 'dark' ? t('common.themeDark') : t('common.themeLight')}
      onClick={() => {
        applyTheme(next)
        setTheme(next)
        if (me.data) update.mutate({ theme: next })
      }}
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  )
}

export function LanguageSwitch() {
  const { t, i18n } = useTranslation()
  const me = useMe()
  const update = useUpdateMe()
  return (
    <label className="lang-switch">
      <GlobeIcon />
      <span className="visually-hidden">{t('common.language')}</span>
      <select
        value={i18n.language === 'en' ? 'en' : 'zh'}
        onChange={(e) => {
          const lang = e.target.value as Lang
          void setLanguage(lang)
          if (me.data) update.mutate({ locale: toLocale(lang) })
        }}
      >
        <option value="zh">中文</option>
        <option value="en">English</option>
      </select>
    </label>
  )
}
