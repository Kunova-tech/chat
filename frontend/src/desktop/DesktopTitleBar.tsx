import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useMatch } from 'react-router'
import { LogoMark } from '../ui/Logo'
import { desktop } from './bridge'
import { TitleBarSearch } from './TitleBarSearch'
import '../styles/titlebar.css'

/** 外壳隐藏了 Windows 标题栏（新版外壳才有 setTitleBarTheme），这时网页自己画顶部那一条 */
export const hasDesktopTitleBar = typeof desktop?.setTitleBarTheme === 'function'

const currentTheme = (): 'dark' | 'light' => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')

/**
 * 桌面版顶部的标题栏：左边标志，中间搜索框（进了应用以后，聊天、团队、搜索页都有；搜所有聊天和频道），右边空出来给 Windows 画最小化、最大化、关闭。
 * 整条可以拖动窗口、双击最大化；搜索框不行。深浅色变了告诉外壳，系统按钮跟着换颜色。
 */
export function DesktopTitleBar() {
  const { t } = useTranslation()

  // 告诉全局样式有标题栏：全屏的弹窗要给它让出顶上那一条
  useEffect(() => {
    // 0.1.17 起的外壳把系统按钮的底色做成透明：标题栏也透明，按钮浮在紫光上（旧外壳的按钮是纯色块，标题栏要和它同色）
    const classes = desktop?.titleBarClear ? ['has-titlebar', 'has-clear-titlebar'] : ['has-titlebar']
    document.documentElement.classList.add(...classes)
    return () => document.documentElement.classList.remove(...classes)
  }, [])

  useEffect(() => {
    const tell = () => desktop?.setTitleBarTheme?.(currentTheme())
    tell()
    // 主题写在 <html data-theme>（lib/theme.ts），换主题、跟随系统变化都会改它
    const observer = new MutationObserver(tell)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  // 进了应用以后的页面都有搜索框（登录页、设密码页这些没有），搜所有聊天和频道
  const inChats = useMatch('/chat/*') !== null
  const inTeam = useMatch('/t/:teamId/*')
  const elsewhere = [
    useMatch('/search'),
    useMatch('/profile'),
    useMatch('/admin/*'),
    useMatch('/platform/*'),
    useMatch('/activity/*'),
    useMatch('/teams'),
    useMatch('/calendar'),
    useMatch('/settings/*'),
  ].some((m) => m !== null)

  return (
    <header className="titlebar" aria-label={t('app.name')}>
      <span className="titlebar-brand" aria-hidden="true">
        <LogoMark size={18} />
        <span>{t('app.name')}</span>
      </span>
      {inChats || inTeam !== null || elsewhere ? (
        <>
          <TitleBarSearch />
          <span />
        </>
      ) : null}
    </header>
  )
}
