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
 * 桌面版顶部的标题栏：左边标志，中间搜索框（在团队里时），右边空出来给 Windows 画最小化、最大化、关闭。
 * 整条可以拖动窗口、双击最大化；搜索框不行。深浅色变了告诉外壳，系统按钮跟着换颜色。
 */
export function DesktopTitleBar() {
  const { t } = useTranslation()

  // 告诉全局样式有标题栏：全屏的弹窗要给它让出顶上那一条
  useEffect(() => {
    document.documentElement.classList.add('has-titlebar')
    return () => document.documentElement.classList.remove('has-titlebar')
  }, [])

  useEffect(() => {
    const tell = () => desktop?.setTitleBarTheme?.(currentTheme())
    tell()
    // 主题写在 <html data-theme>（lib/theme.ts），换主题、跟随系统变化都会改它
    const observer = new MutationObserver(tell)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  const inTeam = useMatch('/t/:teamId/*')
  const teamId = inTeam?.params.teamId

  return (
    <header className="titlebar" aria-label={t('app.name')}>
      <span className="titlebar-brand" aria-hidden="true">
        <LogoMark size={18} />
        <span>{t('app.name')}</span>
      </span>
      {/* 换团队时整个搜索框重新来过，不留上一个团队的字和结果 */}
      {teamId && <TitleBarSearch key={teamId} teamId={teamId} />}
    </header>
  )
}
