import { useEffect } from 'react'
import { useMe } from '../api/account'
import type { Me } from '../api/types'
import i18n, { fromLocale, setLanguage } from '../i18n'
import { applyTheme, storedTheme } from './theme'
import { applyWallpaper } from './wallpaper'

/** 账号里保存的语言、深浅色和聊天背景用到这台设备上：登录时，以及在别的设备上改了以后（me.updated） */
export function applyAccountPreferences(me: Pick<Me, 'locale' | 'theme' | 'wallpaper' | 'wallpaperUrl'>) {
  if (storedTheme() !== me.theme) applyTheme(me.theme)
  // 老服务器没有这个字段：不动这台设备上的
  if (me.wallpaper !== undefined) applyWallpaper(me.wallpaper, me.wallpaperUrl)
  const lang = fromLocale(me.locale)
  if (i18n.language !== lang) void setLanguage(lang)
}

export function useAccountPreferences() {
  const me = useMe().data
  const locale = me?.locale
  const theme = me?.theme
  const wallpaper = me?.wallpaper
  const wallpaperUrl = me?.wallpaperUrl
  useEffect(() => {
    if (locale && theme) applyAccountPreferences({ locale, theme, wallpaper, wallpaperUrl })
  }, [locale, theme, wallpaper, wallpaperUrl])
}
