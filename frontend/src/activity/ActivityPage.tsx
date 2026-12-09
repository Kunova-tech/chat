import { useTranslation } from 'react-i18next'
import { MOBILE, useMediaQuery } from '../chat/useMediaQuery'
import { ActivityList } from './ActivityList'

/**
 * /activity。电脑上左栏是动态列表（AppShell 里的 ActivitySidebar），这里是还没点开一条时的空白；
 * 窄屏（手机外框、拉窄的桌面版）左栏藏起来，这里直接显示列表
 */
export function ActivityPage() {
  const { t } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  if (narrow) {
    return (
      <div className="activity-home-mobile">
        <ActivityList />
      </div>
    )
  }
  return (
    <div className="page page-narrow page-centered activity-pick">
      <p className="page-lead">{t('activity.pickOne')}</p>
    </div>
  )
}

/** 「动态」应用的左栏（不放标题，左边栏已经标着「动态」，筛选直接顶到上面） */
export function ActivitySidebar() {
  const { t } = useTranslation()
  return (
    <aside className="sidebar" aria-label={t('activity.title')}>
      <ActivityList />
    </aside>
  )
}
