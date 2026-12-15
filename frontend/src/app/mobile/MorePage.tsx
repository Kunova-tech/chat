import { departmentLabel } from '../../profile/details'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router'
import { useLogout, useMe, useUpdateMe } from '../../api/account'
import type { Theme } from '../../api/types'
import type { Lang } from '../../i18n'
import { applyTheme, useChosenTheme } from '../../lib/theme'
import { appVersion } from '../../lib/version'
import { useAndroidDownload } from '../../native/androidDownload'
import { ExportLogRow } from '../../native/ExportLogRow'
import { useIphoneInstall } from '../../native/iphoneInstall'
import { AppUpdateRow } from '../../native/AppUpdateRow'
import { native } from '../../native/bridge'
import { DownloadAppLink } from '../../native/DownloadAppLink'
import { Avatar } from '../../ui/Avatar'
import {
  BellIcon,
  BuildingIcon,
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  FolderIcon,
  GlobeIcon,
  TextIcon,
  InfoIcon,
  LogOutIcon,
  MoonIcon,
  ShieldIcon,
} from '../../ui/icons'
import { Sheet } from '../../ui/Sheet'
import { LANGS, useChooseLanguage } from '../../ui/usePreferences'
import { useMobileShell } from './useMobileShell'

const THEMES: Theme[] = ['system', 'dark', 'light']

/**
 * 手机「更多」标签（/more）：我的账号 + 设置 + App 相关，照 Teams 手机版「设置」的分组列表（每组一张圆角卡片）。
 * 不放还没做的功能，也不放右上角已经有的搜索。电脑上这个地址回「聊天」
 */
export function MorePage() {
  const { t, i18n } = useTranslation()
  const mobile = useMobileShell()
  const me = useMe().data
  const update = useUpdateMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const theme = useChosenTheme()
  const chooseLanguage = useChooseLanguage()
  const download = useAndroidDownload()
  const iphone = useIphoneInstall()
  const [sheet, setSheet] = useState<'theme' | 'language' | null>(null)
  if (!mobile) return <Navigate to="/chat" replace />
  const lang: Lang = i18n.language === 'en' ? 'en' : 'zh'
  const close = () => setSheet(null)
  const roleLine = departmentLabel(me?.department, i18n.language) || me?.email

  const chooseTheme = (next: Theme) => {
    applyTheme(next)
    update.mutate({ theme: next })
    close()
  }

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
          <button type="button" className="me-row" onClick={() => setSheet('theme')}>
            <MoonIcon />
            {t('mobile.me.theme')}
            <span className="me-row-value">{t(`profile.themes.${theme}`)}</span>
            <ChevronRightIcon className="more-chevron" />
          </button>
        </li>
        <li>
          <button type="button" className="me-row" onClick={() => setSheet('language')}>
            <GlobeIcon />
            {t('mobile.me.language')}
            <span className="me-row-value">{LANGS.find((l) => l.value === lang)?.label}</span>
            <ChevronRightIcon className="more-chevron" />
          </button>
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
          {me.role === 'superadmin' && (
            <li>
              <Link to="/admin" className="me-row">
                <ShieldIcon />
                {t('mobile.me.admin')}
                <ChevronRightIcon className="more-chevron" />
              </Link>
            </li>
          )}
          {/* 超级管理员的「公司」页 */}
          {me.platformAdmin && (
            <li>
              <Link to="/platform" className="me-row">
                <BuildingIcon />
                {t('mobile.me.platform')}
                <ChevronRightIcon className="more-chevron" />
              </Link>
            </li>
          )}
        </Group>
      )}

      {/* 网页版里没有安装包、也不在 App 里时没有内容，整组（标题带卡片）不出现；拿不到版本号时卡片是空的，样式也把整组藏掉 */}
      {(download || iphone || native) && (
        <Group title={t('mobile.more.app')} className="more-group-app">
          <DownloadAppLink variant="row" />
          <AppUpdateRow />
          <ExportLogRow />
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

      <Sheet open={sheet === 'theme'} onClose={close} side="bottom" label={t('mobile.me.theme')}>
        <p className="sheet-title">{t('mobile.me.theme')}</p>
        {THEMES.map((value) => (
          <button
            key={value}
            type="button"
            className="me-row"
            aria-pressed={theme === value}
            onClick={() => chooseTheme(value)}
          >
            {t(`profile.themes.${value}`)}
            {theme === value && <CheckIcon className="more-check" />}
          </button>
        ))}
      </Sheet>

      <Sheet open={sheet === 'language'} onClose={close} side="bottom" label={t('mobile.me.language')}>
        <p className="sheet-title">{t('mobile.me.language')}</p>
        {LANGS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            className="me-row"
            lang={value === 'en' ? 'en' : 'zh-CN'}
            aria-pressed={lang === value}
            onClick={() => {
              if (value !== lang) chooseLanguage(value)
              close()
            }}
          >
            {label}
            {lang === value && <CheckIcon className="more-check" />}
          </button>
        ))}
      </Sheet>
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
