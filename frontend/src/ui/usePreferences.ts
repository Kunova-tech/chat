import { useMe, useUpdateMe } from '../api/account'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { applyTheme, useResolvedTheme, type Resolved } from '../lib/theme'

/** 深浅色来回切换（现在是深色就换浅色）。登录后也保存到账号，换设备还在 */
export function useToggleTheme(): { theme: Resolved; toggle: () => void } {
  const me = useMe()
  const update = useUpdateMe()
  const theme = useResolvedTheme()
  return {
    theme,
    toggle: () => {
      const next: Resolved = theme === 'dark' ? 'light' : 'dark'
      applyTheme(next)
      if (me.data) update.mutate({ theme: next })
    },
  }
}

export const LANGS: { value: Lang; label: string }[] = [
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'English' },
]

/** 选界面语言；登录后也保存到账号 */
export function useChooseLanguage(): (lang: Lang) => void {
  const me = useMe()
  const update = useUpdateMe()
  return (lang: Lang) => {
    void setLanguage(lang)
    if (me.data) update.mutate({ locale: toLocale(lang) })
  }
}
