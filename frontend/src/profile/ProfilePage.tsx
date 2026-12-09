import { departmentLabel } from './details'
import { useTranslation } from 'react-i18next'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useMe, useUpdateMe } from '../api/account'
import type { Theme } from '../api/types'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { applyTheme, useChosenTheme } from '../lib/theme'
import { ErrorNotice } from '../ui/ErrorNotice'
import { EyeIcon, GlobeIcon, MoonIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { AppLockSetting } from '../native/AppLockSetting'
import { DebugCallButton } from '../native/DebugCallButton'
import { AvatarEditor } from './AvatarEditor'
import { PhoneSetting } from './PhoneSetting'
import { WorkHoursSetting } from './WorkHoursSetting'

/**
 * 「设置 → 个人资料」（/settings/profile）：头像、账号信息（只读，管理员填）、电话、工作时间，
 * 电脑上还有深浅色、语言、已读回执（手机上这几样在「更多」里；退出登录在左边栏头像上面）。排成一组组卡片，和「通知」「关于」一样
 */
export function ProfileSettings() {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const prefs = useUpdateMe()
  const privacy = useUpdateMe()
  const theme = useChosenTheme()
  const lang: Lang = i18n.language === 'en' ? 'en' : 'zh'
  const mobile = useMobileShell()
  // 退出登录后账号数据马上清掉，页面还没跳走的这一下什么也不画
  if (!me) return null

  const chooseLang = (next: Lang) => {
    void setLanguage(next)
    prefs.mutate({ locale: toLocale(next) })
  }

  const chooseTheme = (next: Theme) => {
    applyTheme(next)
    prefs.mutate({ theme: next })
  }

  return (
    <div className="settings-section profile">
      <div className="settings-card settings-card-pad">
        <AvatarEditor me={me}>
          <p className="profile-name name-wrap">{me.displayName}</p>
          <p className="profile-email">{t('profile.nameManaged')}</p>
        </AvatarEditor>
      </div>

      <p className="settings-group-title">{t('profile.account')}</p>
      <dl className="settings-card">
        {(
          [
            ['company', me.companyName],
            ['email', me.email],
            ['department', departmentLabel(me.department, i18n.language)],
          ] as const
        ).map(([key, value]) => (
          <div className="settings-row" key={key}>
            <dt className="settings-row-label">{t(`profile.${key}`)}</dt>
            <dd className={`settings-row-value${value ? '' : ' muted'}`}>{value || t('profile.notSet')}</dd>
          </div>
        ))}
      </dl>
      <p className="settings-foot">{t('profile.detailsManaged')}</p>

      <p className="settings-group-title">{t('profile.contact')}</p>
      <div className="settings-card settings-card-pad settings-card-stack">
        <PhoneSetting me={me} />
        <WorkHoursSetting />
      </div>

      {!mobile && (
        <>
          <p className="settings-group-title">{t('profile.preferences')}</p>
          <div className="settings-card">
            <div className="settings-row">
              <span className="settings-row-icon">
                <MoonIcon />
              </span>
              <span className="settings-row-label settings-row-text" id="theme-label">
                {t('profile.theme')}
              </span>
              <div className="segmented settings-segmented" role="radiogroup" aria-labelledby="theme-label">
                {(['system', 'dark', 'light'] as const).map((value) => (
                  <label key={value}>
                    <input type="radio" name="theme" checked={theme === value} onChange={() => chooseTheme(value)} />
                    {t(`profile.themes.${value}`)}
                  </label>
                ))}
              </div>
            </div>
            <div className="settings-row">
              <span className="settings-row-icon">
                <GlobeIcon />
              </span>
              <span className="settings-row-label settings-row-text" id="language-label">
                {t('common.language')}
              </span>
              <div className="segmented settings-segmented" role="radiogroup" aria-labelledby="language-label">
                {(['zh', 'en'] as const).map((value) => (
                  <label key={value}>
                    <input type="radio" name="language" checked={lang === value} onChange={() => chooseLang(value)} />
                    {value === 'zh' ? '中文' : 'English'}
                  </label>
                ))}
              </div>
            </div>
            <Switch
              icon={<EyeIcon />}
              checked={me.shareReadReceipts !== false}
              disabled={privacy.isPending}
              onChange={(shareReadReceipts) => privacy.mutate({ shareReadReceipts })}
              label={t('profile.readReceipts')}
              hint={t('profile.readReceiptsHint')}
            />
          </div>
          <p className="settings-foot">{t('profile.syncHint')}</p>
          <ErrorNotice error={prefs.error ?? privacy.error} />
        </>
      )}
      <AppLockSetting />
      <DebugCallButton />
    </div>
  )
}
