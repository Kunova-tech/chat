import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useMe, useUpdateMe } from '../api/account'
import type { Theme } from '../api/types'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { applyTheme, useChosenTheme } from '../lib/theme'
import { ErrorNotice } from '../ui/ErrorNotice'
import { Switch } from '../ui/Switch'
import { NotificationSettings } from '../notifications/NotificationSettings'
import { AppLockSetting } from '../native/AppLockSetting'
import { DebugCallButton } from '../native/DebugCallButton'
import { AvatarEditor } from './AvatarEditor'
import { PhoneSetting } from './PhoneSetting'
import { WorkHoursSetting } from './WorkHoursSetting'

/** 个人资料：名字和账号信息只读（名字由公司管理员管理）；头像照片自己传、自己删；语言、深浅色保存在账号里，其他设备马上跟着变 */
export function ProfilePage() {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const prefs = useUpdateMe()
  const privacy = useUpdateMe()
  const theme = useChosenTheme()
  const lang: Lang = i18n.language === 'en' ? 'en' : 'zh'
  const { hash } = useLocation()

  const mobile = useMobileShell()

  // 电脑上 /profile#notifications 直接滚到通知那一节；手机上通知有自己的子页面
  useEffect(() => {
    if (!mobile && hash === '#notifications') {
      document.getElementById('notifications')?.scrollIntoView?.({ block: 'start' })
    }
  }, [hash, mobile])

  if (mobile && hash === '#notifications') return <Navigate to="/settings/notifications" replace />

  const chooseLang = (next: Lang) => {
    void setLanguage(next)
    prefs.mutate({ locale: toLocale(next) })
  }

  const chooseTheme = (next: Theme) => {
    applyTheme(next)
    prefs.mutate({ theme: next })
  }

  return (
    <div className="page page-narrow profile">
      <h1 className="page-title">{t('profile.title')}</h1>
      {/* 手机上语言、深浅色在「更多」里，这句说明不对了，不显示 */}
      {!mobile && <p className="page-lead">{t('profile.lead')}</p>}

      <AvatarEditor me={me}>
        <p className="profile-name name-wrap">{me.displayName}</p>
        <p className="profile-email">{t('profile.nameManaged')}</p>
      </AvatarEditor>

      <dl className="profile-section profile-facts">
        <dt>{t('profile.company')}</dt>
        <dd>{me.companyName}</dd>
        <dt>{t('profile.email')}</dt>
        <dd>{me.email}</dd>
        <dt>{t('profile.department')}</dt>
        <dd className={me.department ? undefined : 'muted'}>{me.department || t('profile.notSet')}</dd>
        <dt>{t('profile.jobTitle')}</dt>
        <dd className={me.jobTitle ? undefined : 'muted'}>{me.jobTitle || t('profile.notSet')}</dd>
      </dl>
      <p className="field-hint profile-facts-hint">{t('profile.detailsManaged')}</p>

      <section className="profile-section">
        <PhoneSetting me={me} />
      </section>

      <section className="profile-section">
        <WorkHoursSetting />
      </section>

      {/* 手机上语言、深浅色、已读回执、通知都在「更多」里，这里只放「我」的东西 */}
      {!mobile && (
        <>
      <fieldset className="profile-section">
        <legend className="field-label">{t('common.language')}</legend>
        <div className="segmented">
          {(['zh', 'en'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="language" checked={lang === value} onChange={() => chooseLang(value)} />
              {value === 'zh' ? '中文' : 'English'}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="profile-section">
        <legend className="field-label">{t('profile.theme')}</legend>
        <div className="segmented">
          {(['system', 'dark', 'light'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="theme" checked={theme === value} onChange={() => chooseTheme(value)} />
              {t(`profile.themes.${value}`)}
            </label>
          ))}
        </div>
        <p className="field-hint">{t('profile.syncHint')}</p>
        {prefs.error ? <ErrorNotice error={prefs.error} /> : null}
      </fieldset>

      <section className="profile-section" aria-labelledby="privacy-title">
        <h2 className="profile-section-title" id="privacy-title">
          {t('profile.privacy')}
        </h2>
        <Switch
          checked={me.shareReadReceipts !== false}
          disabled={privacy.isPending}
          onChange={(shareReadReceipts) => privacy.mutate({ shareReadReceipts })}
          label={t('profile.readReceipts')}
          hint={t('profile.readReceiptsHint')}
        />
        {privacy.error ? <ErrorNotice error={privacy.error} /> : null}
      </section>

      <NotificationSettings />
        </>
      )}
      <AppLockSetting />
      <DebugCallButton />
    </div>
  )
}
