import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import {
  activityKey,
  applyActivityRead,
  markAllActivityRead,
  useActivityList,
  type ActivityFilter,
  type ActivityItem,
} from '../api/activity'
import { useChats } from '../api/chats'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { SidebarHeading } from '../app/SidebarHeading'
import { useNow } from '../calendar/useNow'
import { conversationTitle, usePeopleMap } from '../chat/names'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ActivityRow } from './ActivityRow'

// 「未读」是改版前就有的，改版后照样保留
const FILTERS: ActivityFilter[] = ['all', 'unread', 'mentions', 'reactions', 'invites', 'teams']

/**
 * 动态列表（2026-12 改版草图）：标题「动态」和「全部标为已读」，筛选「全部 / @我 N / 回应 / 日程邀请 / 团队」，
 * 下面按「今天 / 更早」分两段。电脑的左栏和手机的整页都用它（手机顶部栏已经有标题，不再画）。
 * 群聊、频道的名字：频道用服务器给的，小群先看前端已有的聊天列表（那里算得出「几个人的名字」），没有再用服务器给的
 */
export function ActivityList() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data
  const mobile = useMobileShell()
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const list = useActivityList(filter)
  // 「@我」后面的数字：没看的 @我（从「全部」的第一页里数，和列表用同一份缓存）
  const everything = useActivityList('all')
  const unreadMentions = (everything.data?.pages.flatMap((p) => p.items) ?? []).filter((x) => x.kind === 'mention' && !x.read).length
  const chats = useChats()
  const members = usePeopleMap(null)
  const items = mergeReactions(list.data?.pages.flatMap((p) => p.items) ?? [])
  const now = useNow(60_000)
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const today = items.filter((x) => new Date(x.item.createdAt) >= startOfToday)
  const earlier = items.filter((x) => new Date(x.item.createdAt) < startOfToday)

  const whereOf = (item: ActivityItem): string | null => {
    const c = item.conversation
    if (!c || c.type === 'dm') return null
    if (c.type === 'channel') return c.name ? `# ${c.name}` : null
    const known = chats.data?.find((x) => x.id === c.id)
    if (known && me) return conversationTitle(known, members, me.id, t)
    return c.name
  }

  const markAll = () => {
    // 先在本地全标已读，失败了再重新拉；服务器还会把「全部已读」推给自己的其他设备
    applyActivityRead(client, { all: true, unreadCount: 0 })
    void markAllActivityRead().catch(() => client.invalidateQueries({ queryKey: activityKey }))
  }

  const empty =
    filter === 'unread'
      ? t('activity.emptyUnread')
      : filter === 'mentions'
        ? t('activity.emptyMentions')
        : filter === 'all'
          ? t('activity.empty')
          : t('activity.emptyKind')
  // 一个列表，「今天」「更早」两个小标题夹在里面。手机上「全部标为已读」放在第一个小标题的右边（筛选那行放不下）
  const markAllButton = (
    <button type="button" className="sidebar-heading-link" onClick={markAll}>
      {t('activity.markAllRead')}
    </button>
  )
  const group = (title: string, rows: Merged[], first: boolean) =>
    rows.length > 0 && [
      <li key={title} className={mobile && first ? 'activity-group-title has-action' : 'activity-group-title'}>
        <h3>{title}</h3>
        {mobile && first && markAllButton}
      </li>,
      ...rows.map(({ item, also }) => <ActivityRow key={item.id} item={item} also={also} where={whereOf(item)} mobile={mobile} />),
    ]
  return (
    <div className="activity-list">
      {!mobile && (
        <SidebarHeading title={t('activity.title')}>{markAllButton}</SidebarHeading>
      )}
      <div className="activity-bar">
        <div className="chat-filters activity-filters" role="group" aria-label={t('activity.filters.label')}>
          {FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              className="chat-filter"
              aria-pressed={filter === key}
              aria-label={t(`activity.filters.${key}`)}
              onClick={() => setFilter(key)}
            >
              {key === 'mentions' && unreadMentions > 0
                ? t('activity.mentionsCount', { count: unreadMentions })
                : t(`activity.filters.${key}`)}
            </button>
          ))}
        </div>
      </div>
      {list.isError ? (
        <div className="activity-status">
          <ErrorNotice error={list.error} />
          <Button variant="quiet" onClick={() => void list.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : list.isPending ? (
        <p className="activity-status">{t('common.loading')}</p>
      ) : items.length === 0 ? (
        <p className="activity-empty">{empty}</p>
      ) : (
        <ul className="activity-items" aria-label={t('activity.list')}>
          {group(t('activity.today'), today, true)}
          {group(t('activity.earlier'), earlier, today.length === 0)}
        </ul>
      )}
      {list.hasNextPage && (
        <Button variant="quiet" className="activity-more" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t('activity.loadMore')}
        </Button>
      )}
    </div>
  )
}

interface Merged {
  item: ActivityItem
  /** 同一条消息上别人的回应，并进这一行（「周航 等 3 人回应了你的消息」） */
  also: ActivityItem[]
}

/** 几个人回应了同一条消息：合成一行，用最新的那条打头（服务器每人一条，这里只是显示时合起来） */
function mergeReactions(items: ActivityItem[]): Merged[] {
  const out: Merged[] = []
  const byMessage = new Map<string, Merged>()
  for (const item of items) {
    const key = item.kind === 'reaction' && item.message ? item.message.id : null
    const head = key ? byMessage.get(key) : undefined
    if (head) {
      head.also.push(item)
      continue
    }
    const merged = { item, also: [] }
    out.push(merged)
    if (key) byMessage.set(key, merged)
  }
  return out
}
