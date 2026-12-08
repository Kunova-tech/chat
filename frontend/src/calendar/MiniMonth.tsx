import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeftIcon, ChevronRightIcon } from '../ui/icons'
import { dateParam, monthDays, monthHeading, sameDay, startOfMonth, startOfWeek, startOfDay, type CalendarView } from './dates'

interface Props {
  /** 主视图现在看的那天 */
  date: Date
  view: CalendarView
  now: number
  /** 点了某一天：主视图跳到那天（视图不变） */
  onPick: (day: Date) => void
}

/** 左边的小月历：点一天跳过去，现在看的那段（周视图是那一周、日视图是那一天）淡淡涂上底色，今天是实心圆 */
export function MiniMonth({ date, view, now, onPick }: Props) {
  const { t, i18n } = useTranslation()
  const today = new Date(now)
  // 小月历自己翻的月份；主视图换了月份（点了 ‹ ›、「今天」、键盘）就跟过去
  const monthKey = `${date.getFullYear()}-${date.getMonth()}`
  const [nav, setNav] = useState({ key: monthKey, shown: startOfMonth(date) })
  const shown = nav.key === monthKey ? nav.shown : startOfMonth(date)

  const step = (n: number) => setNav({ key: monthKey, shown: new Date(shown.getFullYear(), shown.getMonth() + n, 1) })
  const inRange = (d: Date) => {
    if (view === 'week') return sameDay(startOfWeek(d), startOfWeek(date))
    if (view === 'month') return d.getFullYear() === date.getFullYear() && d.getMonth() === date.getMonth()
    return sameDay(d, date)
  }
  const label = (d: Date) =>
    i18n.language === 'en'
      ? new Intl.DateTimeFormat('en', { dateStyle: 'full' }).format(d)
      : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`

  return (
    <div className="cal-mini">
      <div className="cal-mini-head">
        <span className="cal-mini-title">{monthHeading(shown, i18n.language)}</span>
        <button type="button" className="icon-button icon-button-small" aria-label={t('calendar.miniPrevious')} onClick={() => step(-1)}>
          <ChevronLeftIcon width={16} height={16} />
        </button>
        <button type="button" className="icon-button icon-button-small" aria-label={t('calendar.miniNext')} onClick={() => step(1)}>
          <ChevronRightIcon width={16} height={16} />
        </button>
      </div>
      <div className="cal-mini-grid">
        {[1, 2, 3, 4, 5, 6, 0].map((w) => (
          <span key={w} className="cal-mini-weekday" aria-hidden="true">
            {t(`calendar.weekdayInitials.${w}`)}
          </span>
        ))}
        {monthDays(shown).map((d) => (
          <button
            key={d.getTime()}
            type="button"
            className={[
              'cal-mini-day',
              d.getMonth() !== shown.getMonth() && 'is-outside',
              inRange(startOfDay(d)) && 'is-in-range',
              sameDay(d, today) && 'is-today',
            ]
              .filter(Boolean)
              .join(' ')}
            data-date={dateParam(d)}
            aria-label={label(d)}
            aria-current={sameDay(d, today) ? 'date' : undefined}
            onClick={() => onPick(d)}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  )
}
