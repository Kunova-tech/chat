import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { put } from '../api/client'
import type { NotificationSettings as Settings } from '../api/types'
import { Button } from '../ui/Button'
import { isDesktopApp } from '../desktop/bridge'
import { isNativeApp } from '../native/bridge'
import { isIOS, isStandalone } from '../lib/ios'
import { NativePushSettings } from '../native/NativePushSettings'
import { DesktopSettings } from '../desktop/DesktopSettings'
import { ErrorNotice } from '../ui/ErrorNotice'
import { BellIcon, CalendarIcon, MoonIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { TestRow } from './TestRow'
import { enablePush, pushState, sendTestPush, turnOffPush, type PushState } from './push'
import { settingsKey, useNotificationSettings } from './sounds'


/** 这台设备的时区，比如 Asia/Shanghai。免打扰按它算 */
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/**
 * 「设置 → 通知」（/settings/notifications）上半：这台设备开关推送；桌面版、安卓 App 里是外壳自己的通知设置。
 * 排版照常见的设置页：一组一张卡片，每行左边图标和一句说明，右边开关或按钮
 */
export function NotificationSettings() {
  const { t } = useTranslation()
  return (
    <section className="profile-section settings-section" id="notifications" aria-labelledby="notifications-title">
      <h2 className="visually-hidden" id="notifications-title">
        {t('notifications.title')}
      </h2>
      <p className="settings-group-title settings-group-first">{t('notifications.device')}</p>
      {isDesktopApp ? <DesktopSettings /> : isNativeApp ? <NativePushSettings /> : <DevicePush />}
      <p className="settings-foot">{t('notifications.lead')}</p>
    </section>
  )
}

/** 「设置 → 通知」下半「免打扰」：哪些时间不弹通知。跟着账号走，和这台设备开没开推送无关 */
export function QuietHoursSettings() {
  const { t } = useTranslation()
  return (
    <section className="profile-section settings-section" id="quiet" aria-labelledby="quiet-title">
      <h2 className="settings-group-title" id="quiet-title">
        {t('notifications.quiet')}
      </h2>
      <QuietHours />
    </section>
  )
}

function DevicePush() {
  const { t } = useTranslation()
  const meId = useMe().data?.id
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [tested, setTested] = useState<'sent' | 'none' | null>(null)

  useEffect(() => {
    void pushState().then(setState)
  }, [])

  const run = async (action: () => Promise<PushState | void>) => {
    setBusy(true)
    setError(null)
    setTested(null)
    try {
      const next = await action()
      setState(next ?? (await pushState()))
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    setBusy(true)
    setError(null)
    try {
      const { sent } = await sendTestPush()
      setTested(sent > 0 ? 'sent' : 'none')
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  if (state === null) return null
  const blocked = state === 'insecure' || state === 'unsupported' || state === 'denied'
  const reason =
    state === 'insecure'
      ? t('notifications.insecure', { origin: window.location.origin })
      : state === 'unsupported'
        ? t(isIOS() && !isStandalone() ? 'notifications.iosHomeScreen' : 'notifications.unsupported')
        : state === 'denied'
          ? t(isIOS() ? 'notifications.iosDenied' : 'notifications.denied')
          : ''
  return (
    <>
      <div className="settings-card">
        {blocked ? (
          <div className="settings-row">
            <span className="settings-row-icon">
              <BellIcon />
            </span>
            <span className="settings-row-text">
              <span className="settings-row-label">{t('notifications.push')}</span>
              <span className="field-hint" role="status">
                {reason}
              </span>
            </span>
          </div>
        ) : (
          <Switch
            icon={<BellIcon />}
            checked={state === 'on'}
            disabled={busy}
            onChange={(on) => void run(on ? enablePush : () => turnOffPush(meId))}
            label={t('notifications.push')}
            hint={t(state === 'on' ? 'notifications.deviceOn' : 'notifications.deviceOff')}
          />
        )}
        {state === 'on' && <TestRow busy={busy} tested={tested} onTest={() => void test()} />}
      </div>
      <ErrorNotice error={error} />
    </>
  )
}

/** 周一到周日，按界面语言显示「周一」「Mon」 */
const DAYS = [1, 2, 3, 4, 5, 6, 7]
const dayName = (day: number, lang: string) =>
  new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(new Date(2024, 0, day)) // 2024-01-01 是周一

/** HH:mm 按界面语言显示：中文 22:00，英文 10:00 PM，和时间输入框一致 */
function clock(value: string, lang: string) {
  const [h, m] = value.split(':').map(Number)
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
}

/**
 * 免打扰：「每天定时」和「某几天全天」两个开关互不相干，和 Teams、Slack 一样。
 * 没有保存按钮：开关、日子马上保存，时间停下来 0.6 秒后保存。同一时间只有一个请求在路上，按顺序发，后改的赢。
 */
function QuietHours() {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const settings = useNotificationSettings()
  const [draft, setDraft] = useState<Settings | null>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<unknown>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const latest = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<Settings | null>(null)
  const zone = deviceZone()

  const persist = useCallback(
    (next: Settings) => {
      pending.current = null
      const id = ++latest.current
      setStatus('saving')
      setError(null)
      queue.current = queue.current
        .catch(() => undefined)
        // 不带声音两项：服务器就不改声音（声音在「声音」那一组单独保存，这里的可能是旧的）
        .then(() => {
          const { messageSound: _message, callSound: _call, ...quiet } = next
          return put<Settings>('/api/notifications/settings', quiet)
        })
        .then(
          (saved) => {
            if (id !== latest.current) return
            client.setQueryData(settingsKey, saved)
            setStatus('saved')
          },
          (e: unknown) => {
            if (id !== latest.current) return
            setError(e)
            setStatus('error')
          },
        )
    },
    [client],
  )

  // 离开页面时还没到点的修改马上发出去，不丢
  useEffect(
    () => () => {
      window.clearTimeout(timer.current)
      if (pending.current) persist(pending.current)
    },
    [persist],
  )

  useEffect(() => {
    if (status !== 'saved') return
    const id = window.setTimeout(() => setStatus('idle'), 2500)
    return () => window.clearTimeout(id)
  }, [status])

  const form = draft ?? settings.data
  if (!form) return <ErrorNotice error={settings.error} />

  // 每次保存都用这台设备现在的时区：出差换了时区，改一下就按新时区算
  const change = (patch: Partial<Settings>, delay = 0) => {
    const next = { ...form, ...patch, timeZone: zone }
    setDraft(next)
    window.clearTimeout(timer.current)
    if (delay === 0) {
      persist(next)
    } else {
      pending.current = next
      timer.current = window.setTimeout(() => persist(next), delay)
    }
  }
  const changeTime = (key: 'quietFrom' | 'quietTo', value: string) => {
    // 输入框清空或没填完时只改显示，不保存；离开输入框时恢复成原来的
    if (!value) setDraft({ ...form, [key]: value })
    else change({ [key]: value }, 600)
  }
  const restoreTime = (key: 'quietFrom' | 'quietTo') => {
    if (!form[key] && settings.data) setDraft({ ...form, [key]: settings.data[key] })
  }
  const toggleDay = (day: number) => {
    const days = form.quietDays.includes(day) ? form.quietDays.filter((d) => d !== day) : [...form.quietDays, day]
    change({ quietDays: days.sort((a, b) => a - b) })
  }

  const lang = i18n.language
  const sameTime = form.quietFrom === form.quietTo
  const range =
    form.quietFrom && form.quietTo
      ? t(form.quietTo < form.quietFrom ? 'notifications.dailyOvernight' : 'notifications.dailyRange', {
          from: clock(form.quietFrom, lang),
          to: clock(form.quietTo, lang),
        })
      : ''
  const savedZone = settings.data?.timeZone ?? zone

  return (
    <div className="notify-quiet">
      <div className="settings-card">
        <div className="settings-row-group">
          <Switch
            icon={<MoonIcon />}
            checked={form.quietEnabled}
            onChange={(on) => change({ quietEnabled: on })}
            label={t('notifications.daily')}
            hint={form.quietEnabled ? range : t('notifications.dailyOff')}
          />
          {form.quietEnabled && (
            <div className="quiet-body">
              <div className="quiet-times">
                <label>
                  <span>{t('notifications.from')}</span>
                  <input
                    className="input"
                    type="time"
                    value={form.quietFrom}
                    onChange={(e) => changeTime('quietFrom', e.target.value)}
                    onBlur={() => restoreTime('quietFrom')}
                  />
                </label>
                <label>
                  <span>{t('notifications.to')}</span>
                  <input
                    className="input"
                    type="time"
                    value={form.quietTo}
                    aria-invalid={sameTime || undefined}
                    aria-describedby={sameTime ? 'quiet-same' : undefined}
                    onChange={(e) => changeTime('quietTo', e.target.value)}
                    onBlur={() => restoreTime('quietTo')}
                  />
                </label>
              </div>
              {sameTime && (
                <p className="field-warning" id="quiet-same">
                  {t('notifications.dailySame')}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="settings-row-group">
          <Switch
            icon={<CalendarIcon />}
            checked={form.quietDaysEnabled}
            onChange={(on) => change({ quietDaysEnabled: on })}
            label={t('notifications.days')}
            hint={t('notifications.daysHint')}
          />
          {form.quietDaysEnabled && (
            <fieldset className="quiet-body">
              <legend className="visually-hidden">{t('notifications.daysLabel')}</legend>
              <div className="segmented quiet-days">
                {DAYS.map((day) => (
                  <label key={day}>
                    <input type="checkbox" checked={form.quietDays.includes(day)} onChange={() => toggleDay(day)} />
                    {dayName(day, lang)}
                  </label>
                ))}
              </div>
              {form.quietDays.length === 0 && <p className="field-warning">{t('notifications.daysNone')}</p>}
            </fieldset>
          )}
        </div>
      </div>

      <div className="quiet-footer settings-foot">
        <span>{t('notifications.quietLead')}</span>
        {savedZone === zone ? (
          <span>{t('notifications.timeZone', { zone })}</span>
        ) : (
          <>
            <span>{t('notifications.otherZone', { saved: savedZone, zone })}</span>
            <Button variant="text" size="small" onClick={() => change({})}>
              {t('notifications.useZone', { zone })}
            </Button>
          </>
        )}
        <span className="profile-saved" role="status">
          {status === 'saving' ? t('notifications.saving') : status === 'saved' ? t('notifications.saved') : ''}
        </span>
      </div>
      {status === 'error' && (
        <div className="quiet-error">
          <ErrorNotice error={error} />
          <Button variant="quiet" size="small" onClick={() => persist(form)}>
            {t('notifications.retry')}
          </Button>
        </div>
      )}
    </div>
  )
}
