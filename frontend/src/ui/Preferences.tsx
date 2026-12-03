import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe, useUpdateMe } from '../api/account'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { applyTheme, useResolvedTheme, type Resolved } from '../lib/theme'
import { CheckIcon, GlobeIcon, MoonIcon, SunIcon } from './icons'

/** 深浅色切换。登录后也保存到账号，换设备还在。 */
export function ThemeToggle() {
  const { t } = useTranslation()
  const me = useMe()
  const update = useUpdateMe()
  const theme = useResolvedTheme()
  const next: Resolved = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={next === 'dark' ? t('common.themeDark') : t('common.themeLight')}
      title={next === 'dark' ? t('common.themeDark') : t('common.themeLight')}
      onClick={() => {
        applyTheme(next)
        if (me.data) update.mutate({ theme: next })
      }}
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  )
}

const LANGS: { value: Lang; label: string }[] = [
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'English' },
]

/** 选界面语言；登录后也保存到账号 */
function useChooseLanguage() {
  const me = useMe()
  const update = useUpdateMe()
  return (lang: Lang) => {
    void setLanguage(lang)
    if (me.data) update.mutate({ locale: toLocale(lang) })
  }
}

/** 团队栏里的语言按钮：点开一个小菜单选中文或 English */
export function LanguageMenu() {
  const { t, i18n } = useTranslation()
  const choose = useChooseLanguage()
  const current: Lang = i18n.language === 'en' ? 'en' : 'zh'
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLUListElement>(null)

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  const close = () => {
    setOpen(false)
    button.current?.focus()
  }

  const onMenuKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      items[(at + step + items.length) % items.length]?.focus()
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div className="lang-menu" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-label={t('common.language')}
        title={t('common.language')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <GlobeIcon />
      </button>
      {open && (
        <ul ref={menu} className="lang-menu-list" role="menu" aria-label={t('common.language')} onKeyDown={onMenuKey}>
          {LANGS.map(({ value, label }) => (
            <li key={value} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={value === current}
                lang={value === 'en' ? 'en' : 'zh-CN'}
                onClick={() => {
                  if (value !== current) choose(value)
                  close()
                }}
              >
                {label}
                {value === current && <CheckIcon width={16} height={16} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 登录页右上角用的下拉框 */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation()
  const choose = useChooseLanguage()
  return (
    <label className="lang-switch">
      <GlobeIcon />
      <span className="visually-hidden">{t('common.language')}</span>
      <select
        value={i18n.language === 'en' ? 'en' : 'zh'}
        onChange={(e) => choose(e.target.value as Lang)}
      >
        {LANGS.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}
