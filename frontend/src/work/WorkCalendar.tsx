import { useState } from 'react'
import type { WorkItem } from '../api/work'
import { PlusIcon } from '../ui/icons'
import { addDays, CALENDAR_DAYS, doing, isLate, placeOf, tint } from './rules'
import type { WorkText } from './useWorkText'

/** 日历：放在要做的那天。电脑上拖到哪天就排在哪天做；手机上是按日期排的清单（styles/work.css 按宽窄换） */
export function WorkCalendar({ text, start, page, today, items, onOpen, onPlan, onAdd }: {
  text: WorkText
  start: string
  page: number
  today: string
  items: WorkItem[]
  onOpen: (w: WorkItem) => void
  onPlan: (w: WorkItem, on: string) => void
  onAdd: (on: string) => void
}) {
  const { t, day } = text
  const [held, setHeld] = useState<WorkItem | null>(null)
  const [over, setOver] = useState('')
  const [full, setFull] = useState('')
  const cells = Array.from({ length: CALENDAR_DAYS }, (_, i) => addDays(start, i))
  const byDay = new Map<string, WorkItem[]>()
  for (const w of [...items].sort(text.order)) byDay.set(placeOf(w, today), [...(byDay.get(placeOf(w, today)) ?? []), w])
  const add = (date: string, always?: boolean) =>
    date >= today && (
      <button type="button" className={`wk-icon${always ? '' : ' is-soft'}`} aria-label={t('work.addOn', { date: day(date) })}
        title={t('work.addOn', { date: day(date) })} onClick={() => onAdd(date)}>
        <PlusIcon width={15} height={15} />
      </button>
    )
  const chip = (w: WorkItem) => (
    <button type="button" key={w.id} style={tint(text.levelOf(w).color)} draggable={doing(w)} className={`wk-chip${doing(w) ? '' : ' is-done'}`}
      title={[w.title, text.levelOf(w).name, t('work.dueOn', { date: day(w.due) })].join(' · ')}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', w.title)
        setHeld(w)
      }}
      onDragEnd={() => {
        setHeld(null)
        setOver('')
      }}
      onClick={() => onOpen(w)}>
      <span>{w.title}</span>
      {isLate(w, today) && <small>{t('work.late')}</small>}
    </button>
  )
  return (
    <div className="wk-calendar">
      <div className="wk-month">
        {cells.slice(0, 7).map((date) => <span key={date} className="wk-weekday" aria-hidden="true">{text.weekday(date)}</span>)}
        {cells.map((date) => {
          const list = byDay.get(date) ?? []
          const past = date < today
          return (
            <div key={date} data-day={date}
              className={`wk-day${past ? ' is-past' : ''}${date === today ? ' is-today' : ''}${held && !past && over === date ? ' is-over' : ''}`}
              onDragOver={(e) => {
                if (!held || past) return
                e.preventDefault()
                setOver(date)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (held && !past) onPlan(held, date)
                setHeld(null)
                setOver('')
              }}
              onClick={(e) => {
                if (e.target === e.currentTarget && !past) onAdd(date)
              }}>
              <header>
                <time dateTime={date}>{date === start || date.endsWith('-01') ? day(date) : Number(date.slice(8))}</time>
                {add(date)}
              </header>
              {(full === date || list.length <= 4 ? list : list.slice(0, 3)).map(chip)}
              {list.length > 4 && (
                <button type="button" className="wk-quiet" onClick={() => setFull(full === date ? '' : date)}>
                  {full === date ? t('work.showLess') : t('work.showMore', { count: list.length - 3 })}
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="wk-days">
        {cells.filter((date) => date === today || (byDay.has(date) && (page !== 0 || date > today))).map((date) => (
          <section key={date}>
            <h3 className={date === today ? 'is-today' : undefined}>{day(date)} {text.weekday(date)}{add(date, true)}</h3>
            {(byDay.get(date) ?? []).map(chip)}
          </section>
        ))}
      </div>
    </div>
  )
}
