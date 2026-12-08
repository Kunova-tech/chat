import type { TFunction } from 'i18next'
import type { ActivityItem } from '../api/activity'

/** 点一条动态去哪：消息类的去那个会话并跳到那条（电脑留在动态页，右边打开会话），邀请去日历，加进团队去团队 */
export function activityPath(item: ActivityItem, mobile: boolean): string | null {
  const c = item.conversation
  if (c && item.message) {
    const base = c.teamId ? `/activity/t/${c.teamId}/c/${c.id}` : `/activity/c/${c.id}`
    return `${base}?m=${item.message.id}&seq=${item.message.seq}`
  }
  if (item.event) return `/calendar?event=${item.event.id}`
  if (item.team) return mobile ? `/teams?open=${item.team.id}` : `/t/${item.team.id}`
  return null
}

/** 第一行：谁做了什么。where 是群聊或频道的名字（私聊不带），频道前面加 # */
export function activityHeadline(item: ActivityItem, where: string | null, t: TFunction): string {
  const name = item.actor?.displayName ?? t('activity.unknownPerson')
  switch (item.kind) {
    case 'mention':
      return where ? t('activity.mentionIn', { name, where }) : t('activity.mention', { name })
    case 'reply':
      return where ? t('activity.replyIn', { name, where }) : t('activity.reply', { name })
    case 'reaction':
      return t('activity.reaction', { name, emoji: item.emoji ?? '' })
    case 'calendar_invite':
      return t('activity.invite', { name, title: item.event?.title ?? '' })
    case 'team_added':
      return t('activity.teamAdded', { team: item.team?.name ?? '' })
  }
}

/** 第二行：消息开头（撤回了、只有附件的有固定的话）；邀请是开始时间 */
export function activityDetail(item: ActivityItem, when: (iso: string, allDay: boolean) => string, t: TFunction): string {
  if (item.message) {
    if (item.message.deleted) return t('activity.recalled')
    return item.message.preview || (item.message.attachmentCount > 0 ? t('activity.attachment') : '')
  }
  if (item.event) return when(item.event.startsAt, item.event.allDay)
  return ''
}
