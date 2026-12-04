import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe, useUpdateMe } from '../api/account'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { applyTheme, useResolvedTheme, type Resolved } from '../lib/theme'
import { CheckIcon, ChevronDownIcon, GlobeIcon, MoonIcon, SunIcon } from './icons'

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

/**
 * 选语言的小菜单（中文 / English）。团队栏里只显示地球图标、菜单往右边开；
 * labeled 时（登录页右上角）按钮上写着现在的语言、带个小箭头，菜单往下开、和按钮右边对齐。
 * 不用浏览器自带的下拉框：它在深色主题下是白底黑字的系统样式，和页面不搭。
 */
export function LanguageMenu({ labeled = false }: { labeled?: boolean }) {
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
      {labeled ? (
        <button
          ref={button}
          type="button"
          className="lang-switch"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <GlobeIcon />
          {/* 读屏读成「语言 中文」 */}
          <span className="visually-hidden">{t('common.language')}</span>
          <span className="lang-switch-current" lang={current === 'en' ? 'en' : 'zh-CN'}>
            {LANGS.find((l) => l.value === current)?.label}
          </span>
          <ChevronDownIcon className="lang-switch-chevron" width={16} height={16} />
        </button>
      ) : (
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
      )}
      {open && (
        <ul
          ref={menu}
          className={labeled ? 'lang-menu-list lang-menu-list-down' : 'lang-menu-list'}
          role="menu"
          aria-label={t('common.language')}
          onKeyDown={onMenuKey}
        >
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

/** 登录页右上角：写着现在语言的按钮，点开同一个菜单 */
export function LanguageSwitch() {
  return <LanguageMenu labeled />
}
