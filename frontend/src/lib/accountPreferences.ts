import { useEffect } from 'react'
import { useMe } from '../api/account'
import type { Me } from '../api/types'
import i18n, { fromLocale, setLanguage } from '../i18n'
import { applyTheme, storedTheme } from './theme'

/** 账号里保存的语言和深浅色用到这台设备上：登录时，以及在别的设备上改了以后（me.updated） */
export function applyAccountPreferences(me: Pick<Me, 'locale' | 'theme'>) {
  if (storedTheme() !== me.theme) applyTheme(me.theme)
  const lang = fromLocale(me.locale)
  if (i18n.language !== lang) void setLanguage(lang)
}

export function useAccountPreferences() {
  const me = useMe().data
  const locale = me?.locale
  const theme = me?.theme
  useEffect(() => {
    if (locale && theme) applyAccountPreferences({ locale, theme })
  }, [locale, theme])
}
