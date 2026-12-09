import { Fragment, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  /** 现在看的日子：它所在的月份是选中的那一个 */
  date: Date
  /** 点了一个月：去那个月（这个月就回到今天，别的月是 1 号） */
  onPick: (date: Date) => void
}

/** 往前、往后各列几个月 */
const BEFORE = 12
const AFTER = 24

/**
 * 手机月视图顶上的一排月份（像谷歌日历：点「12月 ▴」展开）：横着滑，选中的月份是实心的，
 * 每年 1 月前面写一下年份（2027）。打开时选中的那个月滚到看得见的地方
 */
export function MonthPills({ date, onPick }: Props) {
  const { t, i18n } = useTranslation()
  const row = useRef<HTMLDivElement>(null)
  const short = new Intl.DateTimeFormat(i18n.language === 'en' ? 'en' : 'zh-CN', { month: 'short' })
  const months = Array.from({ length: BEFORE + AFTER + 1 }, (_, i) => new Date(date.getFullYear(), date.getMonth() - BEFORE + i, 1))

  useLayoutEffect(() => {
    const picked = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    picked?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }, [])

  const pick = (month: Date) => {
    const today = new Date()
    const thisMonth = today.getFullYear() === month.getFullYear() && today.getMonth() === month.getMonth()
    onPick(thisMonth ? today : month)
  }

  return (
    <div ref={row} className="cal-pills" role="group" aria-label={t('calendar.months')}>
      {months.map((m) => {
        const picked = m.getFullYear() === date.getFullYear() && m.getMonth() === date.getMonth()
        return (
          <Fragment key={m.getTime()}>
            {m.getMonth() === 0 && <span className="cal-pills-year">{m.getFullYear()}</span>}
            <button
              type="button"
              className={`cal-pill${picked ? ' is-picked' : ''}`}
              aria-pressed={picked}
              aria-label={t('calendar.monthOf', { year: m.getFullYear(), month: m.getMonth() + 1 })}
              onClick={() => pick(m)}
            >
              {short.format(m)}
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}
