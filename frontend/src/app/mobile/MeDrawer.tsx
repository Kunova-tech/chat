import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useLogout, useMe } from '../../api/account'
import { PresenceRow } from '../../chat/PresencePicker'
import { PersonAvatar } from '../../chat/PersonAvatar'
import { ChevronRightIcon, LogOutIcon, SettingsIcon } from '../../ui/icons'
import { Sheet } from '../../ui/Sheet'

/**
 * 点左上角头像出来的菜单（照 Teams）：名片（点了进个人资料）、状态（在线、忙碌、请勿打扰……）、设置（去「更多」）、退出登录。
 * 通知、免打扰、深浅色、语言、管理后台都在「更多」里，这里不重复
 */
export function MeDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const me = useMe().data
  const logout = useLogout()
  const navigate = useNavigate()

  return (
    <Sheet open={open} onClose={onClose} side="left" label={t('mobile.me.title')}>
      {me && (
        <Link to="/settings/profile" className="me-card" aria-label={t('mobile.me.profile')} onClick={onClose}>
          <PersonAvatar name={me.displayName} userId={me.id} size={44} src={me.avatarUrl} />
          <span className="me-card-text">
            <span className="me-card-name name-wrap">{me.displayName}</span>
            <span className="me-card-email">{me.email}</span>
          </span>
          <ChevronRightIcon className="more-chevron" />
        </Link>
      )}
      <nav className="me-list" aria-label={t('mobile.me.title')}>
        <PresenceRow />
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
