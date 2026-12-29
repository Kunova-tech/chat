import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useMatch } from 'react-router'
import { useTopSearchHere } from '../app/topSearch'
import { useRailInShell } from '../app/railCollapse'
import { RailToggle } from '../app/RailMenu'
import { LogoMark } from '../ui/Logo'
import { desktop } from './bridge'
import { DownloadsButton } from './DownloadsButton'
import { hasDownloads } from './downloads'
import { TitleBarSearch } from './TitleBarSearch'
import '../styles/titlebar.css'

/** 外壳隐藏了 Windows 标题栏（新版外壳才有 setTitleBarTheme），这时网页自己画顶部那一条 */
export const hasDesktopTitleBar = typeof desktop?.setTitleBarTheme === 'function'

const currentTheme = (): 'dark' | 'light' => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')

/**
 * 桌面版顶部的标题栏：左边是收起竖栏的按钮（登录页这些地方是标志），中间搜索框（只在聊天、团队和搜索页里有；搜所有聊天和频道），右边是下载按钮（0.8.0 起的外壳），再右边空出来给 Windows 画最小化、最大化、关闭。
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

  // 搜索框只在聊天和团队里有（和网页版顶栏一样）；日历、动态、设置这些页和登录页都没有。
  // 搜索页也留着：桌面版的搜索页自己不画框，搜的词就在这个框里
  const onSearchPage = useMatch('/search') !== null
  const here = useTopSearchHere() || onSearchPage
  const inShell = useRailInShell()

  return (
    <header className="titlebar" aria-label={t('app.name')}>
      {/* 进了电脑版外框，左上角是收起 / 展开竖栏的按钮（和 Teams 一样）；登录页这些地方还是标志 */}
      {inShell ? (
        <span className="titlebar-start">
          <RailToggle className="titlebar-toggle" />
        </span>
      ) : (
        <span className="titlebar-brand" aria-hidden="true">
          <LogoMark size={18} />
          <span>{t('app.name')}</span>
        </span>
      )}
      {here && <TitleBarSearch />}
      {inShell && hasDownloads && (
        <span className="titlebar-end">
          <DownloadsButton place="titlebar" />
        </span>
      )}
    </header>
  )
}
