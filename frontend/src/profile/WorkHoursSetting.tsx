import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCalendarSettings, useSaveWorkHours, type CalendarSettings } from '../api/calendar'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SaveStatus } from './PhoneSetting'

/** 周一到周日，按界面语言显示「周一」「Mon」 */
const DAYS = [1, 2, 3, 4, 5, 6, 7]
/** 改时间后停多久再存 */
const DELAY = 600
const dayName = (day: number, lang: string) =>
  new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(new Date(2024, 0, day)) // 2024-01-01 是周一

/**
 * 个人资料里设工作时间：哪几天、几点到几点。同事的资料卡上看得到（像 Teams 的 Work hours）。
 * 没有保存按钮（2026-12）：改了停 0.6 秒就存（连着点几天、时间框按上下键连着变，都只存一次）。下班早于上班时不存
 */
export function WorkHoursSetting() {
  const settings = useCalendarSettings()
  if (!settings.data) return null
  // 拿到设置以后才挂表单，初始值就是存着的
  return <WorkHoursForm saved={settings.data} />
}

function WorkHoursForm({ saved }: { saved: CalendarSettings }) {
  const { t, i18n } = useTranslation()
  const save = useSaveWorkHours()
  const [days, setDays] = useState(saved.workDays)
  const [start, setStart] = useState(saved.workStart)
  const [end, setEnd] = useState(saved.workEnd)
  const backwards = start !== '' && end !== '' && end <= start
  const unchanged = days.join() === saved.workDays.join() && start === saved.workStart && end === saved.workEnd
  const invalid = backwards || start === '' || end === ''

  // 等着存的那一份：停顿到点、或者离开页面时发出去
  const pending = useRef<{ workDays: number[]; workStart: string; workEnd: string } | null>(null)
  // useMutation 的 mutate 不会变，effect 里直接用
  const mutate = save.mutate
  const flush = () => {
    if (pending.current) mutate(pending.current)
    pending.current = null
  }

  useEffect(() => {
    if (invalid || unchanged) {
      pending.current = null
      return
    }
    pending.current = { workDays: days, workStart: start, workEnd: end }
    const timer = window.setTimeout(() => {
      if (pending.current) mutate(pending.current)
      pending.current = null
    }, DELAY)
    return () => window.clearTimeout(timer)
  }, [days, start, end, invalid, unchanged, mutate])

  // 改完马上离开设置页：没等到点的那一份也存上
  useEffect(
    () => () => {
      if (pending.current) mutate(pending.current)
    },
    [mutate],
  )

  const toggle = (day: number) => {
    save.reset()
    setDays((current) => (current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort((a, b) => a - b)))
  }

  return (
    <form
      className="work-hours"
      onSubmit={(e) => {
        e.preventDefault()
        flush()
      }}
    >
      <fieldset className="quiet-body">
        <legend className="field-label">{t('profile.workHours')}</legend>
        <div className="segmented quiet-days">
          {DAYS.map((day) => (
            <label key={day}>
              <input type="checkbox" checked={days.includes(day)} onChange={() => toggle(day)} />
              {dayName(day, i18n.language)}
            </label>
          ))}
        </div>
        <div className="quiet-times">
          <label>
            <span>{t('profile.workStart')}</span>
            <input
              className="input"
              type="time"
              value={start}
              onChange={(e) => {
                save.reset()
                setStart(e.target.value)
              }}
            />
          </label>
          <label>
            <span>{t('profile.workEnd')}</span>
            <input
              className="input"
              type="time"
              value={end}
              aria-invalid={backwards || undefined}
              onChange={(e) => {
                save.reset()
                setEnd(e.target.value)
              }}
            />
          </label>
        </div>
        {backwards ? (
          <p className="field-warning">{t('profile.workEndBeforeStart')}</p>
        ) : (
          <p className="field-hint">{t('profile.workHoursHint')}</p>
        )}
      </fieldset>
      <SaveStatus pending={save.isPending} done={save.isSuccess && unchanged} />
      <ErrorNotice error={save.error} />
    </form>
  )
}
