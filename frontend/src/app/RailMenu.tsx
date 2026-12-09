import { useTranslation } from 'react-i18next'
import { Link, useMatch, useNavigate } from 'react-router'
import { useLogout, useMe } from '../api/account'
import { Avatar } from '../ui/Avatar'
import { LogOutIcon } from '../ui/icons'

/**
 * 电脑版左边栏最下面的头像：点了直接进「设置」（个人资料｜通知｜关于），不再弹菜单。
 * 深浅色、语言在「个人资料」里；退出登录是头像上面的小按钮；管理后台在左边栏「日历」下面
 */
export function RailMe() {
  const { t } = useTranslation()
  const me = useMe().data
  const current = useMatch('/settings/*') !== null
  if (!me) return null
  return (
    <Link
      to="/settings/profile"
      className={`rail-me${current ? ' is-current' : ''}`}
      title={t('settings.title')}
      aria-label={t('settings.title')}
      aria-current={current ? 'page' : undefined}
    >
      <Avatar name={me.displayName} seed={me.id} size={36} src={me.avatarUrl} />
    </Link>
  )
}

/** 左边栏下面、搜索和头像之间的「退出登录」：一个小图标按钮，点了直接退出回登录页 */
export function RailSignOut() {
  const { t } = useTranslation()
  const logout = useLogout()
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="icon-button rail-signout"
      title={t('common.signOut')}
      aria-label={t('common.signOut')}
      disabled={logout.isPending}
      onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
    >
      <LogOutIcon />
    </button>
  )
}
