import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useEmployeeActivity, type Employee } from '../api/admin'
import { useAdminTeams } from '../api/teams'
import { formatDateTime } from '../lib/format'
import { ErrorNotice } from '../ui/ErrorNotice'

/** 先显示几条，多的点「显示更多」 */
const FIRST = 8

/** 认得的几种（服务器 AdminActions.SHOWN），别的显示成「管理员操作」 */
const KNOWN = new Set([
  'add_employee',
  'rename',
  'edit_profile',
  'change_email',
  'send_password_link',
  'send_temp_password',
  'disable',
  'enable',
  'grant_superadmin',
  'revoke_superadmin',
  'grant_platform_admin',
  'revoke_platform_admin',
  'delete_avatar',
  'sign_out_everywhere',
  'add_company_admin',
  'team_add_member',
  'team_remove_member',
  'team_change_role',
])

interface Row {
  key: string
  title: string
  sub: string
  at: number
}

/**
 * 管理后台员工详情右栏的「最近动态」（2026-12 照草图）：一条竖线串起来的时间线，新的在上面。
 * 最上面是他上次登录（只存了最后一次）；下面是管理员对他做过的事（管理记录，谁做的、什么时候），
 * 团队名字从团队列表里找，找不到（团队删了）写「已删除的团队」。
 */
export function EmployeeActivity({ employee: e }: { employee: Employee }) {
  const { t, i18n } = useTranslation()
  const meId = useMe().data?.id
  const activity = useEmployeeActivity(e.id)
  const teams = useAdminTeams()
  const [all, setAll] = useState(false)
  const teamName = (id?: string | null) => teams.data?.find((team) => team.id === id)?.name ?? t('admin.activity.goneTeam')

  const rows: Row[] = (activity.data ?? []).map((a, i) => ({
    key: `${a.at}-${a.action}-${i}`,
    title: t(KNOWN.has(a.action) ? `admin.activity.${a.action}` : 'admin.activity.other', { team: teamName(a.teamId) }),
    sub: t('admin.activity.byAt', {
      actor: a.actorId === meId ? t('common.you') : a.actorName,
      time: formatDateTime(a.at, i18n.language),
    }),
    at: Date.parse(a.at),
  }))
  if (e.lastSignInAt) {
    rows.push({ key: 'sign-in', title: t('admin.activity.signIn'), sub: formatDateTime(e.lastSignInAt, i18n.language), at: Date.parse(e.lastSignInAt) })
  }
  rows.sort((a, b) => b.at - a.at)
  const shown = all ? rows : rows.slice(0, FIRST)

  return (
    <section className="employee-activity" aria-labelledby="ep-activity">
      <h3 id="ep-activity" className="employee-side-title">
        {t('admin.activity.title')}
      </h3>
      <ErrorNotice error={activity.error} />
      {activity.isPending ? (
        <p className="field-hint">{t('common.loading')}</p>
      ) : rows.length === 0 ? (
        <p className="field-hint">{t('admin.activity.empty')}</p>
      ) : (
        <ol className="employee-timeline">
          {shown.map((row) => (
            <li key={row.key}>
              <span className="employee-timeline-title">{row.title}</span>
              <span className="employee-timeline-sub">{row.sub}</span>
            </li>
          ))}
        </ol>
      )}
      {!all && rows.length > FIRST && (
        <button type="button" className="employee-timeline-more" onClick={() => setAll(true)}>
          {t('admin.activity.more', { count: rows.length - FIRST })}
        </button>
      )}
    </section>
  )
}
