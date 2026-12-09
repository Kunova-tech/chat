import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMatch } from 'react-router'
import { TitleBarSearch } from '../desktop/TitleBarSearch'
import { SearchIcon } from '../ui/icons'
import { LogoMark } from '../ui/Logo'
import { TopBarRight } from './TopBarRight'
import '../styles/titlebar.css'

/**
 * 网页版（电脑宽度）进了应用以后最上面的一条：左边标志，中间搜索框（Ctrl+K 把光标放进来，打字出下拉）。
 * 和桌面版的标题栏（desktop/DesktopTitleBar.tsx）长得一样，只是不能拖窗口、右边不用给 Windows 的按钮让位。
 * 桌面版自己有标题栏，就不画这一条。
 * 搜索页自己有大搜索框，在那里这条只留标志，不放第二个框
 */
export function TopBar() {
  const { t } = useTranslation()
  const onSearchPage = useMatch('/search') !== null
  return (
    <header className="titlebar titlebar-web">
      <span className="titlebar-brand" aria-hidden="true">
        <LogoMark size={22} />
        <span>{t('app.name')}</span>
      </span>
      {onSearchPage ? <span /> : <LazySearch />}
      <TopBarRight />
    </header>
  )
}

/**
 * 搜索框要用所有团队的频道列表、同事名字（打字时马上匹配会话名）。
 * 没点进去之前先放一个长得一样的假框，不去拉这些；点一下、Tab 进来或按 Ctrl+K 才换成真的，光标直接在里面
 */
function LazySearch() {
  const { t } = useTranslation()
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    if (armed) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setArmed(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [armed])

  if (armed) return <TitleBarSearch autoFocus />
  return (
    <div className="titlebar-search">
      <SearchIcon />
      {/* 和真框一样是 combobox（读屏软件听到的一样） */}
      <input
        type="search"
        role="combobox"
        aria-expanded={false}
        placeholder={t('search.placeholder')}
        aria-label={t('search.label')}
        autoComplete="off"
        readOnly
        onFocus={() => setArmed(true)}
      />
      <kbd className="titlebar-kbd">Ctrl K</kbd>
    </div>
  )
}
