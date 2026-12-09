import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useLogout, useMe, useUpdateMe } from '../api/account'
import type { Theme } from '../api/types'
import type { Lang } from '../i18n'
import { ConvoMenu, type ConvoMenuItem } from '../chat/ConvoMenu'
import { applyTheme, useChosenTheme } from '../lib/theme'
import { Avatar } from '../ui/Avatar'
import { BellIcon, BellOffIcon, ChevronRightIcon, InfoIcon, LogOutIcon, ShieldIcon } from '../ui/icons'
import { LANGS, useChooseLanguage } from '../ui/usePreferences'

const THEMES: Theme[] = ['system', 'dark', 'light']

/**
 * 电脑版左边栏最下面的头像：点开一个菜单（和手机的头像菜单一样）。
 * 名片（进个人资料）、通知、免打扰、关于（版本）、深浅色三选一、语言、退出登录
 */
export function RailMe() {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const update = useUpdateMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const theme = useChosenTheme()
  const chooseLanguage = useChooseLanguage()
  const button = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  if (!me) return null
  const lang: Lang = i18n.language === 'en' ? 'en' : 'zh'

  const open = () => {
    const box = button.current?.getBoundingClientRect()
    // 菜单贴着头像右边；y 给到窗口底，菜单自己会往上挪到放得下
    if (box) setAt({ x: box.right + 10, y: window.innerHeight })
  }

  const items: ConvoMenuItem[] = [
    {
      key: 'profile',
      label: t('mobile.me.profile'),
      content: (
        <>
          <Avatar name={me.displayName} seed={me.id} size={40} src={me.avatarUrl} />
          <span className="rail-menu-card-text">
            <span className="rail-menu-card-name">{me.displayName}</span>
            <span className="rail-menu-card-email">{me.email}</span>
          </span>
          <ChevronRightIcon />
        </>
      ),
      onSelect: () => navigate('/profile'),
    },
    {
      key: 'notifications',
      label: t('settings.notifications'),
      icon: <BellIcon />,
      onSelect: () => navigate('/settings/notifications'),
    },
    {
      key: 'quiet',
      label: t('settings.quiet'),
      icon: <BellOffIcon />,
      onSelect: () => navigate('/settings/quiet'),
    },
    // 管理后台从竖栏挪到这里，只有管理员有
    ...(me.role === 'superadmin'
      ? [{ key: 'admin', label: t('admin.open'), icon: <ShieldIcon />, onSelect: () => navigate('/admin') } satisfies ConvoMenuItem]
      : []),
    ...THEMES.map((value, i): ConvoMenuItem => ({
      key: `theme-${value}`,
      label: t(`profile.themes.${value}`),
      section: i === 0 ? t('mobile.me.theme') : undefined,
      checked: theme === value,
      onSelect: () => {
        applyTheme(value)
        update.mutate({ theme: value })
      },
    })),
    ...LANGS.map(({ value, label }, i): ConvoMenuItem => ({
      key: `lang-${value}`,
      label,
      section: i === 0 ? t('mobile.me.language') : undefined,
      checked: lang === value,
      onSelect: () => {
        if (value !== lang) chooseLanguage(value)
      },
    })),
    // 关于：现在的版本
    {
      key: 'about',
      label: t('settings.about'),
      icon: <InfoIcon />,
      separated: true,
      onSelect: () => navigate('/settings/about'),
    },
    {
      key: 'signOut',
      label: t('common.signOut'),
      icon: <LogOutIcon />,
      danger: true,
      separated: true,
      onSelect: () => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) }),
    },
  ]

  return (
    <>
      <button
        ref={button}
        type="button"
        className="rail-me"
        title={t('mobile.openMenu')}
        aria-label={t('mobile.openMenu')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        // 菜单开着时再点头像：只关菜单，不要被「点到外面」先关掉又重新打开
        onPointerDown={(e) => at && e.stopPropagation()}
        onClick={() => (at ? setAt(null) : open())}
      >
        <Avatar name={me.displayName} seed={me.id} size={36} src={me.avatarUrl} />
      </button>
      {at && (
        <ConvoMenu
          x={at.x}
          y={at.y}
          className="rail-menu"
          label={t('mobile.me.title')}
          items={items}
          onClose={(restoreFocus) => {
            setAt(null)
            if (restoreFocus) button.current?.focus()
          }}
        />
      )}
    </>
  )
}
