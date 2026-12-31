import type { TFunction } from 'i18next'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { LateCode, WorkBoard, WorkItem, WorkPriority } from '../api/work'
import { BUILT_IN, daysBetween, doing, type Level } from './rules'

/** 名字短一点叫：「Chong Kai Xin」叫 Kai Xin，「Daniel Khoo」叫 Daniel，中文名照旧 */
export function shortName(name: string) {
  const parts = name.trim().split(/\s+/)
  return parts.length === 3 ? parts.slice(1).join(' ') : parts[0]
}

const locale = (lang: string) => (lang.startsWith('zh') ? 'zh-CN' : 'en-GB')

/** 日期是公司那边的日子，按 UTC 读、按 UTC 写，这台设备在哪个时区都不会差一天 */
export function dayFormat(lang: string, options: Intl.DateTimeFormatOptions) {
  const f = new Intl.DateTimeFormat(locale(lang), { timeZone: 'UTC', ...options })
  return (date: string) => f.format(Date.parse(date))
}

/** 固定的三种加上自己加的，急的在前。自己加的插在它排的位置：固定的三种在 1000、2000、3000 */
export function allLevels(t: TFunction, custom: WorkPriority[]): Level[] {
  const own = new Map(custom.map((p) => [p.id, p]))
  const place = (l: Level) => own.get(l.id)?.order ?? (BUILT_IN.findIndex((b) => b.id === l.id) + 1) * 1000
  return [...BUILT_IN.map((l) => ({ ...l, name: t(`work.priority.${l.id}`) })), ...own.values()].sort((a, b) => place(a) - place(b))
}

/** 这一页上的日期、人名、优先级怎么写 */
export function useWorkText(board: WorkBoard | undefined) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  return useMemo(() => {
    const near = dayFormat(lang, { month: 'short', day: 'numeric' })
    const far = dayFormat(lang, { year: 'numeric', month: 'short', day: 'numeric' })
    const longWeekday = dayFormat(lang, { weekday: 'long' })
    const now = board?.mine.today ?? ''
    // 离今天半年以内不写年份，跨年那几天不会每一格都是「2027年」
    const day = (date: string) => (now && Math.abs(daysBetween(date, now)) < 180 ? near : far)(date)
    const clock = new Intl.DateTimeFormat(locale(lang), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    const names = new Map([...(board?.people ?? []), ...(board?.mine.people ?? [])].map((p) => [p.id, p.name]))
    const levels = allLevels(t, [...(board?.priorities ?? []), ...(board?.mine.priorities ?? [])])
    const levelOf = (w: WorkItem) => levels.find((l) => l.id === w.priority) ?? levels.find((l) => l.id === 'normal')!
    const left = (due: string, today: string) => {
      const n = daysBetween(due, today)
      return n < 0 ? t('work.over', { count: -n }) : n === 0 ? t('work.dueToday') : t('work.left', { count: n })
    }
    // 别的 Head 加的优先级看得到，但自己加工作时不能选
    const usable = new Set<string>([...BUILT_IN.map((l) => l.id), ...(board?.mine.priorities ?? []).map((p) => p.id)])
    return {
      t,
      day,
      weekday: dayFormat(lang, { weekday: 'short' }),
      stamp: (at: string) => clock.format(new Date(at)),
      reason: (code: LateCode, note?: string | null) =>
        note ? t('work.reasonWithNote', { reason: t(`work.reason.${code}`), note }) : t(`work.reason.${code}`),
      nameOf: (id: string | null | undefined) => (id ? names.get(id) : undefined) ?? t('work.someone'),
      choices: levels.filter((l) => usable.has(l.id)),
      levelOf,
      /** 急的在前，一样急的快到期的在前 */
      order: (a: WorkItem, b: WorkItem) => levels.indexOf(levelOf(a)) - levels.indexOf(levelOf(b)) || a.due.localeCompare(b.due),
      cycle: (w: WorkItem) =>
        !w.cycle ? ''
          : w.cycle.every === 'day' ? t('work.every.day')
            : w.cycle.every === 'week' ? t('work.every.week', { weekday: longWeekday(w.cycle.anchor) })
              : t('work.every.month', { day: Number(w.cycle.anchor.slice(8)) }),
      /** 最后一栏：还剩几天；交了的写哪天交 */
      leftOf: (w: WorkItem, today: string) => (doing(w) ? left(w.due, today) : t('work.sentOn', { date: day(w.finished ?? w.due) })),
      has: (w: WorkItem, words: string) =>
        [w.title, w.content, names.get(w.by), names.get(w.assignee ?? ''), levelOf(w).name].join('\n').toLowerCase().includes(words),
    }
  }, [t, lang, board])
}

export type WorkText = ReturnType<typeof useWorkText>
