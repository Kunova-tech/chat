import { departmentLabel } from '../../profile/details'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router'
import { useLogout, useMe, useUpdateMe } from '../../api/account'
import { appVersion } from '../../lib/version'
import { useAndroidDownload } from '../../native/androidDownload'
import { AppUpdateRow } from '../../native/AppUpdateRow'
import { native } from '../../native/bridge'
import { DownloadAppLink } from '../../native/DownloadAppLink'
import { Avatar } from '../../ui/Avatar'
import {
  BellIcon,
  ChevronRightIcon,
  EyeIcon,
  FolderIcon,
  TextIcon,
  InfoIcon,
  LogOutIcon,
  ShieldIcon,
} from '../../ui/icons'
import { useMobileShell } from './useMobileShell'

/**
 * 手机「更多」标签（/more）：我的账号 + 设置 + App 相关，照 Teams 手机版「设置」的分组列表（每组一张圆角卡片）。
 * 不放还没做的功能，也不放右上角已经有的搜索；深浅色、语言在「外观」里设，这里不再重复一行。电脑上这个地址回「聊天」
 */
export function MorePage() {
  const { t, i18n } = useTranslation()
  const mobile = useMobileShell()
  const me = useMe().data
  const update = useUpdateMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const download = useAndroidDownload()
  if (!mobile) return <Navigate to="/chat" replace />
  const roleLine = departmentLabel(me?.department, i18n.language) || me?.email

  return (
    <div className="more-page">
      {me && (
        <div className="more-card">
          <Link to="/settings/profile" className="me-row more-me">
            <Avatar name={me.displayName} seed={me.id} size={56} src={me.avatarUrl} />
            <span className="more-me-text">
              <span className="more-me-name name-clip">{me.displayName}</span>
              <span className="more-me-line name-clip">{roleLine}</span>
            </span>
            <ChevronRightIcon className="more-chevron" />
          </Link>
        </div>
      )}

      {/* 所有聊天和频道里发过的文件 */}
      <div className="more-card">
        <Link to="/files" className="me-row">
          <FolderIcon />
          {t('files.title')}
          <ChevronRightIcon className="more-chevron" />
        </Link>
      </div>

      <Group title={t('mobile.more.settings')}>
        <li>
          <Link to="/settings/notifications" className="me-row">
            <BellIcon />
            {t('settings.notifications')}
            <ChevronRightIcon className="more-chevron" />
          </Link>
        </li>
        <li>
          <Link to="/settings/appearance" className="me-row">
            <TextIcon />
            {t('appearance.title')}
            <ChevronRightIcon className="more-chevron" />
          </Link>
        </li>
        <li>
          <label className="me-row more-switch">
            <EyeIcon />
            <span className="more-switch-label">{t('profile.readReceipts')}</span>
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={me?.shareReadReceipts !== false}
              disabled={!me || update.isPending}
              onChange={(e) => update.mutate({ shareReadReceipts: e.target.checked })}
            />
          </label>
        </li>
      </Group>

      {(me?.role === 'superadmin' || me?.platformAdmin) && (
        <Group title={t('mobile.more.manage')}>
          {/* 管理后台（超级管理员的「所有公司」也在里面） */}
          {(me.role === 'superadmin' || me.platformAdmin) && (
            <li>
              <Link to="/admin" className="me-row">
                <ShieldIcon />
                {t('mobile.me.admin')}
                <ChevronRightIcon className="more-chevron" />
              </Link>
            </li>
          )}
        </Group>
      )}

      {/* 网页版里没有安装包、也不在 App 里时没有内容，整组（标题带卡片）不出现；拿不到版本号时卡片是空的，样式也把整组藏掉 */}
      {(download || native) && (
        <Group title={t('mobile.more.app')} className="more-group-app">
          <DownloadAppLink variant="row" />
          <AppUpdateRow />
        </Group>
      )}

      {/* 关于：右边直接写着现在的网页版本，点进去看打包时间和 App 外壳的版本 */}
      <div className="more-card">
        <Link to="/settings/about" className="me-row">
          <InfoIcon />
          {t('settings.about')}
          <span className="me-row-value">{t('settings.versionShort', { version: appVersion.commit })}</span>
          <ChevronRightIcon className="more-chevron" />
        </Link>
      </div>

      <div className="more-card">
        <button
          type="button"
          className="me-row more-logout"
          onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
        >
          <LogOutIcon />
          {t('common.signOut')}
        </button>
      </div>

    </div>
  )
}

/** 一组：上面一行小标题，下面一张圆角卡片（里面是一排 <li>） */
function Group({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={className ? `more-group ${className}` : 'more-group'}>
      <h2 className="more-heading">{title}</h2>
      <ul className="more-card">{children}</ul>
    </section>
  )
}
