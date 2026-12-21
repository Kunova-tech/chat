import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCalendarSettings, useSaveWorkHours, type CalendarSettings } from '../api/calendar'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useNow } from '../calendar/useNow'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SaveStatus } from './PhoneSetting'

/** 周一到周日 */
const DAYS = [1, 2, 3, 4, 5, 6, 7]
/** 改了以后停多久再存 */
const DELAY = 600
/** 横条从 06 点画到 24 点 */
const FROM = 6
const TO = 24
const pct = (hours: number) => `${((Math.min(Math.max(hours, FROM), TO) - FROM) / (TO - FROM)) * 100}%`
const hoursOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h + (m || 0) / 60
}
const dayName = (day: number, lang: string) =>
  new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(new Date(2024, 0, day)) // 2024-01-01 是周一

const zoneLabel = (s: CalendarSettings, lang: string) => {
  const zone = s.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  try {
    return (
      new Intl.DateTimeFormat(lang, { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')
        ?.value ?? zone
    )
  } catch {
    return zone
  }
}

/**
 * 个人资料里的「工作时间」（2026-12 改成直接在图上改）：标题右边就是上班、下班两个时间框；
 * 一周七天的横条，点左边的「周一」「周六」就在上班、休息之间切换。今天那条上竖线是现在几点，旁边写着时间。
 * 没有保存按钮：改了停 0.6 秒就存（连着点几天只存一次），下班早于上班不存，离开页面时没存的那一版也发出去。
 * 同事打开资料卡时看得到（像 Teams 的 Work hours）
 */
export function WorkHoursSetting() {
  const settings = useCalendarSettings()
  if (!settings.data) return null
  // 拿到设置以后才挂表单，初始值就是存着的
  return <WorkHoursEditor saved={settings.data} />
}

function WorkHoursEditor({ saved }: { saved: CalendarSettings }) {
  const { t, i18n } = useTranslation()
  const mobile = useMobileShell()
  const save = useSaveWorkHours()
  const [days, setDays] = useState(saved.workDays)
  const [start, setStart] = useState(saved.workStart)
  const [end, setEnd] = useState(saved.workEnd)
  const backwards = start !== '' && end !== '' && end <= start
  const unchanged = days.join() === saved.workDays.join() && start === saved.workStart && end === saved.workEnd
  const invalid = backwards || start === '' || end === ''

  // 等着存的那一份：停顿到点、或者离开页面时发出去
  const pending = useRef<{ workDays: number[]; workStart: string; workEnd: string } | null>(null)
  const mutate = save.mutate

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

  const now = new Date(useNow())
  const today = now.getDay() === 0 ? 7 : now.getDay()
  const nowHours = now.getHours() + now.getMinutes() / 60
  const nowText = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit', hour12: false }).format(now)
  const startH = start ? hoursOf(start) : FROM
  const endH = end ? hoursOf(end) : FROM
  const ticks = mobile ? [6, 12, 18, 24] : [6, 9, 12, 15, 18, 21, 24]

  return (
    <div className="work-hours-edit">
      <div className="profile-panel-head">
        <h3 id="profile-hours-title" className="profile-panel-title">
          {t('profile.workHours')}
        </h3>
        <span className="work-hours-times">
          <input
            className="work-hours-time"
            type="time"
            value={start}
            aria-label={t('profile.workStart')}
            onChange={(e) => {
              save.reset()
              setStart(e.target.value)
            }}
          />
          <span aria-hidden="true">–</span>
          <input
            className="work-hours-time"
            type="time"
            value={end}
            aria-label={t('profile.workEnd')}
            aria-invalid={backwards || undefined}
            onChange={(e) => {
              save.reset()
              setEnd(e.target.value)
            }}
          />
          <span className="profile-panel-note">{zoneLabel(saved, i18n.language)}</span>
        </span>
      </div>

      <div className="profile-hours">
        <ul className="profile-hours-days">
          {DAYS.map((day) => {
            const on = days.includes(day)
            return (
              <li key={day} className={on ? '' : 'is-off'}>
                <button
                  type="button"
                  className="profile-hours-day"
                  aria-pressed={on}
                  title={on ? t('profile.dayOffSet') : t('profile.dayOnSet')}
                  onClick={() => toggle(day)}
                >
                  {dayName(day, i18n.language)}
                </button>
                <button type="button" className="profile-hours-track" tabIndex={-1} aria-hidden="true" onClick={() => toggle(day)}>
                  {on ? (
                    <span className="profile-hours-bar" style={{ left: pct(startH), width: `calc(${pct(endH)} - ${pct(startH)})` }} />
                  ) : (
                    <span className="profile-hours-off">{t('profile.dayOff')}</span>
                  )}
                  {day === today && nowHours >= FROM && (
                    <span className="profile-hours-now" style={{ left: pct(nowHours) }}>
                      <span className="profile-hours-now-label">
                        {t('profile.nowLabel')} {nowText}
                      </span>
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
        <div className="profile-hours-ticks" aria-hidden="true">
          {ticks.map((h) => (
            <span key={h} style={{ left: pct(h) }}>
              {String(h).padStart(2, '0')}
            </span>
          ))}
        </div>
      </div>

      {backwards ? (
        <p className="field-warning">{t('profile.workEndBeforeStart')}</p>
      ) : (
        <p className="profile-hours-tip muted">
          {t('profile.workHoursTip')}
          <SaveStatus pending={save.isPending} done={save.isSuccess && unchanged} />
        </p>
      )}
      <ErrorNotice error={save.error} />
    </div>
  )
}
