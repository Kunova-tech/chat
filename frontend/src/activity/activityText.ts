import type { TFunction } from 'i18next'
import type { ActivityItem } from '../api/activity'
import { stickerLabel } from '../chat/stickerText'
import { formatClock } from '../chat/voice'

/** 点一条动态去哪：消息类的去那个会话并跳到那条（电脑留在动态页，右边打开会话），邀请去日历，加进团队去团队 */
export function activityPath(item: ActivityItem, mobile: boolean): string | null {
  const c = item.conversation
  if (c && item.message) {
    const base = c.teamId ? `/activity/t/${c.teamId}/c/${c.id}` : `/activity/c/${c.id}`
    return `${base}?m=${item.message.id}&seq=${item.message.seq}`
  }
  if (item.event) return `/calendar?event=${item.event.id}`
  if (item.kind === 'file_comment' && item.file) return `/files?open=${item.file.id}&panel=comments`
  if (item.file) return item.file.folder ? `/files/drive/${item.file.id}` : '/files/shared'
  if (item.release) return `/activity/updates?v=${item.release.id}`
  if (item.team) return mobile ? `/teams?open=${item.team.id}` : `/t/${item.team.id}`
  return null
}

/** 第一行：谁（被加进团队的那条是团队名）。像 Teams 一样名字单独一行，名字再长也只截名字 */
export function activityWho(item: ActivityItem, t: TFunction): string {
  if (item.kind === 'team_added') return item.team?.name ?? t('activity.unknownPerson')
  if (item.kind === 'release') return t('app.name')
  return item.actor?.displayName ?? t('activity.unknownPerson')
}

/** 第二行：做了什么。动词在前、地点在后（where 是群聊或频道的名字，私聊不带，频道前面加 #），太长只截掉地点 */
export function activityAction(item: ActivityItem, where: string | null, t: TFunction): string {
  switch (item.kind) {
    case 'mention':
      return where ? t('activity.mentionIn', { where }) : t('activity.mention')
    case 'reply':
      return where ? t('activity.replyIn', { where }) : t('activity.reply')
    case 'reaction':
      return t('activity.reaction', { emoji: item.emoji ?? '' })
    case 'calendar_invite':
      return t('activity.invite', { title: item.event?.title ?? '' })
    case 'team_added':
      return t('activity.teamAdded')
    case 'file_shared':
      return t(item.file?.folder ? 'activity.folderShared' : 'activity.fileShared')
    case 'file_comment':
      return t('activity.fileComment')
    case 'release':
      return t('activity.release', { version: item.release?.version ?? '' })
  }
}

/** 第三行：消息开头（撤回了、只有附件的有固定的话）；邀请是开始时间；更新内容是第一条的标题（按界面语言）和还有几项 */
export function activityDetail(
  item: ActivityItem,
  when: (iso: string, allDay: boolean) => string,
  t: TFunction,
  lang = 'zh',
): string {
  if (item.message) {
    if (item.message.deleted) return t('activity.recalled')
    if (item.message.sticker) return stickerLabel({ emoji: item.message.preview || null }, t)
    if (item.message.preview) return item.message.preview
    if (item.message.voiceMs) return t('activity.voice', { time: formatClock(item.message.voiceMs) })
    if (item.message.roundMs != null) {
      return t('activity.round', { time: item.message.roundMs ? formatClock(item.message.roundMs) : '' }).trim()
    }
    return item.message.attachmentCount > 0 ? t('activity.attachment') : ''
  }
  if (item.event) return when(item.event.startsAt, item.event.allDay)
  if (item.file) return item.file.name
  if (item.release) {
    const { title, titleEn, count } = item.release
    const first = (lang.startsWith('en') && titleEn) || title
    return count > 1 ? t('activity.releaseMore', { title: first, count: count - 1 }) : first
  }
  return ''
}
