import type { TFunction } from 'i18next'
import type { CalendarEvent, EventKind } from '../api/calendar'

// 「+」里的几种（像谷歌日历）：菜单顺序、显示的标题、按种类加的 class

/** 「+」展开后的顺序，和谷歌一样从上到下：生日、工作地点、专注时间、外出、任务、事件 */
export const CREATE_KINDS: EventKind[] = ['birthday', 'working_location', 'focus', 'out_of_office', 'task', 'event']

/** 格子和列表里显示的标题：工作地点写「在家办公」「在 xx」，别的就是标题 */
export function eventTitle(e: Pick<CalendarEvent, 'kind' | 'title' | 'locationKind' | 'locationName'>, t: TFunction) {
  if (e.kind === 'working_location' && e.locationKind) {
    return t(`calendar.locationLine.${e.locationKind}`, { name: e.locationName || e.title })
  }
  return e.title || t('calendar.untitled')
}

/** 加在事件格子、卡片上的 class：按种类换样子（外出是斜条纹，工作地点是一行小字），做完的任务划掉 */
export const kindClass = (e: Pick<CalendarEvent, 'kind' | 'done'>) =>
  e.kind === 'event' ? '' : ` cal-kind-${e.kind}${e.kind === 'task' && e.done ? ' is-done' : ''}`
