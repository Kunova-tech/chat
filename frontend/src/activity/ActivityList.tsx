import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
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
import { ConvoMenu } from '../chat/ConvoMenu'
import { conversationTitle, usePeopleMap } from '../chat/names'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CheckIcon, MoreIcon } from '../ui/icons'
import { ActivityRow } from './ActivityRow'

const FILTERS: ActivityFilter[] = ['all', 'unread', 'mentions']

/**
 * 动态列表：顶上「全部 / 未读 / @我」和 ⋯（全部标为已读），下面一条一条。电脑的左栏和手机的整页都用它。
 * 群聊、频道的名字：频道用服务器给的，小群先看前端已有的聊天列表（那里算得出「几个人的名字」），没有再用服务器给的
 */
export function ActivityList() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data
  const mobile = useMobileShell()
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const list = useActivityList(filter)
  const chats = useChats()
  const members = usePeopleMap(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  const items = list.data?.pages.flatMap((p) => p.items) ?? []

  const whereOf = (item: ActivityItem): string | null => {
    const c = item.conversation
    if (!c || c.type === 'dm') return null
    if (c.type === 'channel') return c.name ? `#${c.name}` : null
    const known = chats.data?.find((x) => x.id === c.id)
    if (known && me) return conversationTitle(known, members, me.id, t)
    return c.name
  }

  const markAll = () => {
    // 先在本地全标已读，失败了再重新拉；服务器还会把「全部已读」推给自己的其他设备
    applyActivityRead(client, { all: true, unreadCount: 0 })
    void markAllActivityRead().catch(() => client.invalidateQueries({ queryKey: activityKey }))
  }

  const empty = filter === 'unread' ? t('activity.emptyUnread') : filter === 'mentions' ? t('activity.emptyMentions') : t('activity.empty')
  return (
    <div className="activity-list">
      <div className="activity-bar">
        <div className="chat-filters activity-filters" role="group" aria-label={t('activity.filters.label')}>
          {FILTERS.map((key) => (
            <button key={key} type="button" className="chat-filter" aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {t(`activity.filters.${key}`)}
            </button>
          ))}
        </div>
        <button
          ref={moreButton}
          type="button"
          className="icon-button"
          title={t('activity.menu')}
          aria-label={t('activity.menu')}
          aria-haspopup="menu"
          aria-expanded={menuAt !== null}
          onPointerDown={(e) => {
            if (menuAt) e.stopPropagation()
          }}
          onClick={(e) => {
            if (menuAt) return setMenuAt(null)
            const box = e.currentTarget.getBoundingClientRect()
            setMenuAt({ x: box.right, y: box.bottom + 4 })
          }}
        >
          <MoreIcon />
        </button>
      </div>
      {menuAt && (
        <ConvoMenu
          x={menuAt.x}
          y={menuAt.y}
          alignRight
          label={t('activity.menu')}
          items={[{ key: 'read-all', label: t('activity.markAllRead'), icon: <CheckIcon />, onSelect: markAll }]}
          onClose={(restoreFocus) => {
            setMenuAt(null)
            if (restoreFocus) moreButton.current?.focus()
          }}
        />
      )}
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
          {items.map((item) => (
            <ActivityRow key={item.id} item={item} where={whereOf(item)} mobile={mobile} />
          ))}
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
