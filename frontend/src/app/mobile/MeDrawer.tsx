import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useLogout, useMe } from '../../api/account'
import { Avatar } from '../../ui/Avatar'
import { BellIcon, BellOffIcon, ChevronRightIcon, LogOutIcon, SettingsIcon } from '../../ui/icons'
import { Sheet } from '../../ui/Sheet'

/**
 * 点左上角头像出来的菜单（照 Teams）：名片（点了进个人资料）、通知、免打扰、设置（去「更多」）、退出登录。
 * 深浅色、语言、管理后台都在「更多」里，这里不重复
 */
export function MeDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const me = useMe().data
  const logout = useLogout()
  const navigate = useNavigate()

  return (
    <Sheet open={open} onClose={onClose} side="left" label={t('mobile.me.title')}>
      {me && (
        <Link to="/profile" className="me-card" aria-label={t('mobile.me.profile')} onClick={onClose}>
          <Avatar name={me.displayName} seed={me.id} size={44} src={me.avatarUrl} />
          <span className="me-card-text">
            <span className="me-card-name name-wrap">{me.displayName}</span>
            <span className="me-card-email">{me.email}</span>
          </span>
          <ChevronRightIcon className="more-chevron" />
        </Link>
      )}
      <nav className="me-list" aria-label={t('mobile.me.title')}>
        <Link to="/settings/notifications" className="me-row" onClick={onClose}>
          <BellIcon />
          {t('settings.notifications')}
        </Link>
        <Link to="/settings/quiet" className="me-row" onClick={onClose}>
          <BellOffIcon />
          {t('settings.quiet')}
        </Link>
        <Link to="/more" className="me-row" onClick={onClose}>
          <SettingsIcon />
          {t('mobile.me.settings')}
        </Link>
        <button
          type="button"
          className="me-row me-row-danger"
          onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
        >
          <LogOutIcon />
          {t('common.signOut')}
        </button>
      </nav>
    </Sheet>
  )
}
