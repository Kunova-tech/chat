import { departmentLabel } from './details'
import { useTranslation } from 'react-i18next'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useMe, useUpdateMe } from '../api/account'
import { ErrorNotice } from '../ui/ErrorNotice'
import { EyeIcon } from '../ui/icons'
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
  const privacy = useUpdateMe()
  const mobile = useMobileShell()
  // 退出登录后账号数据马上清掉，页面还没跳走的这一下什么也不画
  if (!me) return null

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
          <ErrorNotice error={privacy.error} />
        </>
      )}
      <AppLockSetting />
      <DebugCallButton />
    </div>
  )
}
