import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { PRESENCE_CHOICES, shownStatusOf, useMyPresence, useSetMyPresence } from '../api/conversations'
import type { Me } from '../api/types'
import { PersonCard } from '../chat/PersonCard'
import { PresenceMark } from '../chat/PresencePicker'
import { hintOf } from '../chat/presence'
import { AppLockSetting } from '../native/AppLockSetting'
import { DebugCallButton } from '../native/DebugCallButton'
import { Button } from '../ui/Button'
import { BuildingIcon, ClockIcon, EyeIcon, PencilIcon, LockIcon, MailIcon, PhoneIcon } from '../ui/icons'
import { AvatarEditor } from './AvatarEditor'
import { CoverEditor } from './CoverEditor'
import { departmentLabel } from './details'
import { PhoneSetting } from './PhoneSetting'
import { WorkHoursSetting } from './WorkHoursSetting'

/**
 * 「设置 → 个人资料」（/settings/profile，2026-12 照设计稿 A 改版）：
 * 上面一条紫色封面，大头像压在封面边上（点了换照片），旁边是名字、角色、公司和现在的状态，「同事看到的样子」打开自己的资料卡；
 * 下面左边「状态」（六个选项两行三列，和竖栏头像角上的菜单是同一个状态）和「关于我」（电话点了能改，邮箱、部门管理员填），
 * 右边「工作时间」（一周七天的横条，红线是现在，「改工作时间」展开原来的表单）。手机上一栏从上往下排。
 * 退出登录在左边栏头像上面；已读回执人人都有，没有开关
 */
export function ProfileSettings() {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const [preview, setPreview] = useState(false)
  // 退出登录后账号数据马上清掉，页面还没跳走的这一下什么也不画
  if (!me) return null
  const role = me.platformAdmin ? 'profile.rolePlatform' : me.role === 'superadmin' ? 'profile.roleAdmin' : null

  return (
    <div className="settings-section profile profile-a">
      <CoverEditor me={me} />
      {/* 名字占满头像右边一整行，下面一行角色、公司、状态，再下面一排小按钮（同事看到的样子、删除照片） */}
      <AvatarEditor
        me={me}
        hero
        actions={
          <Button variant="quiet" size="small" onClick={() => setPreview(true)}>
            <EyeIcon width={15} height={15} />
            {t('profile.preview')}
          </Button>
        }
      >
        <h2 className="profile-hero-name name-wrap">{me.displayName}</h2>
        <p className="profile-hero-meta">
          {role && <span className="profile-role">{t(role)}</span>}
          <span>{me.companyName}</span>
          <MyStatusLabel />
        </p>
      </AvatarEditor>
      <PersonCard userId={me.id} open={preview} onClose={() => setPreview(false)} />

      <div className="profile-grid">
        <div className="profile-col">
          <section className="settings-card profile-panel" aria-labelledby="profile-status-title">
            <h3 id="profile-status-title" className="profile-panel-title">{t('profile.statusTitle')}</h3>
            <StatusGrid />
          </section>
          <section className="settings-card profile-panel" aria-labelledby="profile-about-title">
            <h3 id="profile-about-title" className="profile-panel-title">{t('profile.aboutTitle')}</h3>
            <AboutMe me={me} lang={i18n.language} />
          </section>
        </div>
        <section className="settings-card profile-panel" aria-labelledby="profile-hours-title">
          <WorkHoursPanel />
        </section>
      </div>
      <p className="settings-foot">{t('profile.autoSave')}</p>

      <AppLockSetting />
      <DebugCallButton />
    </div>
  )
}

/** 名字下面那行最后的「● 在线」：菜单上选的叫什么就写什么 */
function MyStatusLabel() {
  const { t } = useTranslation()
  const choice = useMyPresence().data ?? 'auto'
  return (
    <span className="profile-hero-status">
      <PresenceMark status={shownStatusOf(choice)} />
      {t(`presence.${choice}`)}
    </span>
  )
}

/** 六个状态两行三列（手机两列三行），选中的浅紫底；选中的那个有说明时写在下面 */
function StatusGrid() {
  const { t } = useTranslation()
  const choice = useMyPresence().data ?? 'auto'
  const set = useSetMyPresence()
  const hint = hintOf(choice)
  return (
    <>
      <div className="profile-status-grid" role="radiogroup" aria-label={t('presence.title')}>
        {PRESENCE_CHOICES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === choice}
            className="profile-status-option"
            onClick={() => c !== choice && set.mutate(c)}
          >
            <PresenceMark status={shownStatusOf(c)} />
            {t(`presence.${c}`)}
          </button>
        ))}
      </div>
      {hint && <p className="profile-panel-foot">{t(hint)}</p>}
      {set.isError && <p className="field-warning" role="alert">{t('presence.failed')}</p>}
    </>
  )
}

function AboutRow({ icon, children, sub, end }: { icon: ReactNode; children: ReactNode; sub?: ReactNode; end?: ReactNode }) {
  return (
    <div className="profile-about-row">
      <span className="settings-row-icon" aria-hidden="true">{icon}</span>
      <span className="profile-about-text">
        <span className="profile-about-main">{children}</span>
        {sub && <span className="profile-about-sub">{sub}</span>}
      </span>
      {end}
    </div>
  )
}

/** 关于我：电话（点「改」展开表单），登录邮箱和部门只能看（管理员填） */
function AboutMe({ me, lang }: { me: Me; lang: string }) {
  const { t } = useTranslation()
  const dept = departmentLabel(me.department, lang)
  return (
    <div className="profile-about">
      {/* 电话那一行本身就是输入框：点了直接改，离开就存 */}
      <div className="profile-about-row">
        <span className="settings-row-icon" aria-hidden="true">
          <PhoneIcon />
        </span>
        <span className="profile-about-text">
          <PhoneSetting me={me} />
        </span>
        {/* 右边一支笔：看得出这一行能改，点了光标进输入框 */}
        <button
          type="button"
          className="profile-about-edit"
          aria-label={t('profile.editPhone')}
          title={t('profile.editPhone')}
          onClick={() => {
            const box = document.getElementById('profile-phone-input') as HTMLInputElement | null
            box?.focus()
            box?.select()
          }}
        >
          <PencilIcon width={15} height={15} aria-hidden="true" />
        </button>
      </div>
      <AboutRow icon={<MailIcon />} sub={t('profile.emailManaged')} end={<LockIcon className="profile-about-lock" aria-label={t('profile.locked')} />}>
        {me.email}
      </AboutRow>
      <AboutRow icon={<BuildingIcon />} sub={dept ? t('profile.department') : t('profile.detailsManaged')}>
        {dept || <span className="profile-not-set">{t('profile.notSet')}</span>}
      </AboutRow>
    </div>
  )
}

/** 工作时间：直接在图上改（WorkHoursSetting），下面一行浅紫的说明 */
function WorkHoursPanel() {
  const { t } = useTranslation()
  return (
    <>
      <WorkHoursSetting />
      <p className="profile-hours-note">
        <ClockIcon width={15} height={15} aria-hidden="true" />
        {t('profile.workHoursHint')}
      </p>
    </>
  )
}
