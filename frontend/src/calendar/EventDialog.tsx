import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useSaveEvent,
  type CalendarEvent,
  type CalendarEventInput,
  type EventKind,
  type LocationKind,
  type Recurrence,
} from '../api/calendar'
import { useOpenChat } from '../api/chats'
import { useColleagues } from '../api/users'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { CloseIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { fieldError } from '../lib/errors'
import {
  addDays,
  DEFAULT_REMINDER,
  dateParam,
  fromInputs,
  RECURRENCES,
  recurrenceLabel,
  reminderLabel,
  REMINDERS,
  timeInput,
} from './dates'
import { useMyConversations } from './useMyConversations'

/** 和聊天里开小群一样：最多选 8 个人（不含自己） */
const MAX_CHAT_PEOPLE = 8

interface Invitee {
  id: string
  displayName: string
  avatarUrl?: string | null
}

interface Props {
  /** 修改：已有的事件（整个系列，开始和结束是第一次）；不给就是新建 */
  event?: CalendarEvent
  /** 新建时预填的开始时间（点了格子的那个时间） */
  initialStart?: Date
  /** 新建时预填的结束时间（拖选或快速新建带过来的）；不给就是开始后 30 分钟 */
  initialEnd?: Date
  /** 新建时预填的标题和是不是全天（快速新建点「更多选项」带过来的） */
  initialTitle?: string
  initialAllDay?: boolean
  /** 新建哪一种（「+」菜单里选的），不给是事件；修改时看事件本身 */
  kind?: EventKind
  /** 新建时预填关联的会话（从聊天右边的详情面板「安排会议」进来），默认是线上会议 */
  initialConversationId?: string
  onClose: () => void
  /** 存好了，带回存下的事件 */
  onSaved?: (event: CalendarEvent) => void
}

/** 只有一天、一定是全天的种类：生日、工作地点 */
const ONE_DAY: EventKind[] = ['birthday', 'working_location']
/** 能自己选全天还是几点的种类（专注时间总是几点到几点） */
const CAN_BE_ALL_DAY: EventKind[] = ['event', 'task', 'out_of_office']
const LOCATIONS: LocationKind[] = ['office', 'home', 'other']

/**
 * 新建和修改事件，以及「+」里的另外几种（任务、外出、专注时间、工作地点、生日），按种类显示不同的栏：
 * 只有事件能请人、选频道、开线上会议；外出和专注时间能自动拒绝会议；工作地点选办公室 / 在家 / 其他地点。
 * 只在要用的时候才挂上（关了就卸掉），所以每次打开都是新填的
 */
export function EventDialog(props: Props) {
  const { event, initialStart, initialEnd, initialTitle, initialAllDay, kind: newKind, initialConversationId, onClose, onSaved } = props
  const { t } = useTranslation()
  const formId = useId()
  const conversationFieldId = useId()
  const conversations = useMyConversations()
  const save = useSaveEvent()
  const openChat = useOpenChat()
  const kind: EventKind = event?.kind ?? newKind ?? 'event'
  const isEvent = kind === 'event'
  const oneDay = ONE_DAY.includes(kind)
  const canDecline = kind === 'out_of_office' || kind === 'focus'

  // 生日、工作地点、外出、任务默认全天（谷歌也是这样）；专注时间总是几点到几点
  const startsAllDay = event?.allDay ?? initialAllDay ?? (kind === 'focus' ? false : kind !== 'event')
  const seed = (() => {
    if (event) return { start: new Date(event.start), end: new Date(event.end) }
    const start = initialStart ?? roundedNow()
    return { start, end: initialEnd ?? new Date(start.getTime() + (startsAllDay ? 24 * 60 : 30) * 60_000) }
  })()
  const allDayEnd = startsAllDay ? addDays(seed.end, -1) : seed.end

  const defaultTitle = kind === 'out_of_office' || kind === 'focus' ? t(`calendar.kinds.${kind}`) : ''
  const [title, setTitle] = useState(event?.title ?? initialTitle ?? defaultTitle)
  const [allDay, setAllDay] = useState(startsAllDay)
  const [date, setDate] = useState(dateParam(seed.start))
  const [startTime, setStartTime] = useState(startsAllDay ? '09:00' : timeInput(seed.start))
  const [endDate, setEndDate] = useState(dateParam(allDayEnd))
  const [endTime, setEndTime] = useState(startsAllDay ? '09:30' : timeInput(seed.end))
  const [recurrence, setRecurrence] = useState<Recurrence>(event?.recurrence ?? (kind === 'birthday' ? 'yearly' : 'none'))
  const [reminder, setReminder] = useState<number | null>(event ? event.reminderMinutes : isEvent ? DEFAULT_REMINDER : null)
  const [autoDecline, setAutoDecline] = useState(event?.autoDecline ?? canDecline)
  const [declineMessage, setDeclineMessage] = useState(event?.declineMessage ?? (canDecline ? t(`calendar.declineDefault.${kind}`) : ''))
  const [mute, setMute] = useState(event?.muteNotifications ?? kind === 'focus')
  const [locationKind, setLocationKind] = useState<LocationKind>(event?.locationKind ?? 'office')
  const [locationName, setLocationName] = useState(event?.locationName ?? '')
  const [invitees, setInvitees] = useState<Invitee[]>(() => (event ? event.attendees.map((a) => ({ id: a.userId, displayName: a.displayName })) : []))
  const [conversationId, setConversationId] = useState(event?.conversation?.id ?? initialConversationId ?? '')
  const [online, setOnline] = useState(event?.online ?? !!initialConversationId)
  const [notes, setNotes] = useState(event?.notes ?? '')
  const [query, setQuery] = useState('')
  const [local, setLocal] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)

  const colleagues = useColleagues(query, query.trim() !== '')
  const results = (colleagues.data ?? []).filter((p) => !invitees.some((i) => i.id === p.id))

  // 已经选了的会话如果不在我的列表里（比如事件是别人建的、我已经退出），也留在下拉里
  const choices = [...conversations]
  if (event?.conversation && !choices.some((c) => c.id === event.conversation!.id)) {
    const c = event.conversation
    choices.push({ id: c.id, kind: c.kind, label: c.kind === 'channel' ? `# ${c.title ?? ''}` : (c.title ?? t('calendar.chat')) })
  }

  const hasInvitees = isEvent && (invitees.length > 0 || conversationId !== '')
  const multiDay = !allDay && endDate !== date
  // 任务只有一个时刻（几点要做），结束是开始后 30 分钟
  const pointInTime = kind === 'task'
  const startDay = fromInputs(date, '00:00') ?? seed.start

  /** 开始日期或时间变了，结束跟着挪，事件的长短不变 */
  function moveStart(nextDate: string, nextTime: string) {
    const before = allDay ? fromInputs(date, '00:00') : fromInputs(date, startTime)
    const after = allDay ? fromInputs(nextDate, '00:00') : fromInputs(nextDate, nextTime)
    const endBefore = allDay ? fromInputs(endDate, '00:00') : fromInputs(endDate, endTime)
    setDate(nextDate)
    setStartTime(nextTime)
    if (!before || !after || !endBefore) return
    const end = new Date(endBefore.getTime() + (after.getTime() - before.getTime()))
    setEndDate(dateParam(end))
    if (!allDay) setEndTime(timeInput(end))
  }

  function build(): { start: Date; end: Date } | null {
    const start = fromInputs(date, allDay ? '00:00' : startTime)
    if (start && (oneDay || (pointInTime && allDay))) return { start, end: addDays(start, 1) }
    if (start && pointInTime) return { start, end: new Date(start.getTime() + 30 * 60_000) }
    const lastDay = fromInputs(endDate, allDay ? '00:00' : endTime)
    if (!start || !lastDay) {
      setLocal({ start: 'invalid' })
      return null
    }
    const end = allDay ? addDays(lastDay, 1) : lastDay
    if (end <= start) {
      setLocal({ end: 'before_start' })
      return null
    }
    return { start, end }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setFailure(null)
    setLocal({})
    const cleanTitle = title.trim()
    if (!cleanTitle && kind !== 'working_location') {
      setLocal({ title: 'required' })
      return
    }
    if (kind === 'working_location' && locationKind === 'other' && !locationName.trim()) {
      setLocal({ locationName: 'required' })
      return
    }
    const range = build()
    if (!range) return
    if (online && !conversationId && invitees.length === 0) {
      setLocal({ online: 'online_needs_conversation' })
      return
    }
    if (online && !conversationId && invitees.length > MAX_CHAT_PEOPLE) {
      setLocal({ attendeeIds: 'too_many_for_chat' })
      return
    }
    setBusy(true)
    try {
      let linked = conversationId || null
      // 线上会议只约了几个人、没选频道或聊天：先和他们开一个聊天（一个人是私聊，几个人是小群），会议在那里开
      if (online && !linked) linked = (await openChat.mutateAsync(invitees.map((i) => i.id))).id
      const input: CalendarEventInput = {
        kind,
        title: cleanTitle,
        notes: notes.trim() || undefined,
        start: range.start.toISOString(),
        end: range.end.toISOString(),
        allDay: oneDay || allDay,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        recurrence: kind === 'birthday' ? 'yearly' : recurrence,
        reminderMinutes: kind === 'out_of_office' || kind === 'working_location' ? null : reminder,
        online: isEvent && online,
        conversationId: isEvent ? linked : null,
        attendeeIds: isEvent ? invitees.map((i) => i.id) : [],
      }
      if (canDecline) {
        input.autoDecline = autoDecline
        input.declineMessage = autoDecline ? declineMessage.trim() : ''
      }
      if (kind === 'focus') input.muteNotifications = mute
      if (kind === 'working_location') {
        input.locationKind = locationKind
        input.locationName = locationKind === 'other' ? locationName.trim() : ''
      }
      const saved = await save.mutateAsync({ eventId: event?.eventId, input })
      onSaved?.(saved)
      onClose()
    } catch (err) {
      setFailure(err)
    } finally {
      setBusy(false)
    }
  }

  const localMessage = (code: string | undefined) => (code ? t(`calendar.errors.${code}`, { defaultValue: t(`errors.field.${code}`) }) : undefined)
  const fieldMessage = (field: string) => {
    const code = local[field]
    return code ? localMessage(code) : fieldError(failure, field, t)
  }

  return (
    <Dialog
      open
      className="cal-dialog"
      title={t(`calendar.${event ? 'editKind' : 'newKind'}.${kind}`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} busy={busy}>
            {hasInvitees ? t('calendar.sendInvites') : t('calendar.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="cal-form" onSubmit={(e) => void submit(e)} noValidate>
        {!isEvent && <p className="field-hint cal-kind-hint">{t(`calendar.kindHint.${kind}`)}</p>}

        {kind === 'working_location' ? (
          <fieldset className="cal-choices">
            <legend className="field-label">{t('calendar.location.label')}</legend>
            {LOCATIONS.map((l) => (
              <label key={l} className={`cal-choice${locationKind === l ? ' is-on' : ''}`}>
                <input type="radio" name={`${formId}-location`} value={l} checked={locationKind === l} onChange={() => setLocationKind(l)} />
                <span>{t(`calendar.location.${l}`)}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <TextField
            label={t('calendar.fieldTitle')}
            value={title}
            autoFocus
            maxLength={200}
            placeholder={kind === 'birthday' ? t('calendar.birthdayPlaceholder') : undefined}
            error={fieldMessage('title')}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
        {kind === 'working_location' && locationKind === 'other' && (
          <TextField
            label={t('calendar.locationName')}
            value={locationName}
            autoFocus
            maxLength={100}
            error={fieldMessage('locationName')}
            onChange={(e) => setLocationName(e.target.value)}
          />
        )}

        {CAN_BE_ALL_DAY.includes(kind) && <Switch checked={allDay} onChange={setAllDay} label={t('calendar.allDay')} />}

        {oneDay || (pointInTime && allDay) ? (
          <TextField label={t('calendar.date')} type="date" value={date} onChange={(e) => moveStart(e.target.value, startTime)} />
        ) : pointInTime ? (
          <div className="cal-row">
            <TextField label={t('calendar.date')} type="date" value={date} onChange={(e) => moveStart(e.target.value, startTime)} />
            <TextField label={t('calendar.startTime')} type="time" step={1800} value={startTime} onChange={(e) => moveStart(date, e.target.value)} />
          </div>
        ) : allDay ? (
          <div className="cal-row">
            <TextField label={t('calendar.startDate')} type="date" value={date} onChange={(e) => moveStart(e.target.value, startTime)} />
            <TextField
              label={t('calendar.endDate')}
              type="date"
              value={endDate}
              error={fieldMessage('end')}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
        ) : (
          <div className="cal-row">
            <TextField label={t('calendar.date')} type="date" value={date} onChange={(e) => moveStart(e.target.value, startTime)} />
            {/* 开始、结束包成一组：窄的时候日期占一行，下面两个时间并排，不会剩一个时间框单独占一行 */}
            <div className="cal-times">
              <TextField
                label={t('calendar.startTime')}
                type="time"
                step={1800}
                value={startTime}
                onChange={(e) => moveStart(date, e.target.value)}
              />
              <TextField
                label={t('calendar.endTime')}
                type="time"
                step={1800}
                value={endTime}
                error={fieldMessage('end')}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
            {multiDay && (
              <TextField label={t('calendar.endDate')} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            )}
          </div>
        )}
        {fieldMessage('start') && <p className="field-error">{fieldMessage('start')}</p>}

        <div className="cal-row">
          <label className="field">
            <span className="field-label">{t('calendar.repeat')}</span>
            {/* 生日总是每年，不能改 */}
            <select
              className="select"
              value={recurrence}
              disabled={kind === 'birthday'}
              onChange={(e) => setRecurrence(e.target.value as Recurrence)}
            >
              {(kind === 'birthday' ? (['yearly'] as Recurrence[]) : RECURRENCES).map((r) => (
                <option key={r} value={r}>
                  {recurrenceLabel(r, startDay, t)}
                </option>
              ))}
            </select>
          </label>
          {kind !== 'out_of_office' && kind !== 'working_location' && (
            <label className="field">
              <span className="field-label">{t('calendar.reminder.label')}</span>
              <select
                className="select"
                value={reminder === null ? '' : String(reminder)}
                onChange={(e) => setReminder(e.target.value === '' ? null : Number(e.target.value))}
              >
                {REMINDERS.map((m) => (
                  <option key={m ?? 'none'} value={m === null ? '' : String(m)}>
                    {reminderLabel(m, t)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {event && event.recurrence !== 'none' && <p className="field-hint">{t('calendar.editSeriesHint')}</p>}

        {canDecline && (
          <>
            <Switch checked={autoDecline} onChange={setAutoDecline} label={t('calendar.autoDecline')} hint={t('calendar.autoDeclineHint')} />
            {autoDecline && (
              <label className="field">
                <span className="field-label">{t('calendar.declineMessage')}</span>
                <textarea
                  className="input cal-notes"
                  rows={2}
                  maxLength={500}
                  value={declineMessage}
                  onChange={(e) => setDeclineMessage(e.target.value)}
                />
                {fieldMessage('declineMessage') && <span className="field-error">{fieldMessage('declineMessage')}</span>}
              </label>
            )}
          </>
        )}
        {kind === 'focus' && <Switch checked={mute} onChange={setMute} label={t('calendar.muteNotifications')} />}

        {isEvent && (
          <>
            <fieldset className="cal-invite">
              <legend className="visually-hidden">{t('calendar.invite')}</legend>
              <TextField
                label={t('calendar.invitePeople')}
                type="search"
                value={query}
                maxLength={100}
                placeholder={t('calendar.invitePlaceholder')}
                error={fieldMessage('attendeeIds')}
                onChange={(e) => setQuery(e.target.value)}
              />
              {invitees.length > 0 && (
                <ul className="pick-chips" aria-label={t('calendar.invitedList')}>
                  {invitees.map((p) => (
                    <li key={p.id} className="pick-chip">
                      <span className="name-clip" title={p.displayName}>
                        {p.displayName}
                      </span>
                      <button
                        type="button"
                        className="icon-button icon-button-small"
                        aria-label={t('chat.unpick', { name: p.displayName })}
                        onClick={() => setInvitees((list) => list.filter((x) => x.id !== p.id))}
                      >
                        <CloseIcon width={12} height={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {query.trim() !== '' && (
                <ul className="pick-list cal-results" aria-label={t('chat.colleagueResults')}>
                  {results.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="pick-row pick-person"
                        onClick={() => {
                          setInvitees((list) => [...list, { id: p.id, displayName: p.displayName, avatarUrl: p.avatarUrl }])
                          setQuery('')
                        }}
                      >
                        <Avatar name={p.displayName} seed={p.id} size={28} src={p.avatarUrl} />
                        <span className="pick-text">
                          <span className="pick-name name-clip">{p.displayName}</span>
                          <span className="pick-meta name-clip">{p.email}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                  {results.length === 0 && colleagues.isSuccess && <li className="dialog-text">{t('chat.noColleagues')}</li>}
                </ul>
              )}
              <div className="field">
                <label className="field-label" htmlFor={conversationFieldId}>
                  {t('calendar.inviteConversation')}
                </label>
                <select id={conversationFieldId} className="select" value={conversationId} onChange={(e) => setConversationId(e.target.value)}>
                  <option value="">{t('calendar.noConversation')}</option>
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <span className="field-hint">{t('calendar.inviteConversationHint')}</span>
              </div>
            </fieldset>

            <Switch
              checked={online}
              onChange={setOnline}
              label={t('calendar.onlineMeeting')}
              hint={online && !conversationId ? t('calendar.onlineHint') : undefined}
            />
            {fieldMessage('online') && <p className="field-error">{fieldMessage('online')}</p>}
          </>
        )}

        {kind !== 'working_location' && (
          <label className="field">
            <span className="field-label">{t('calendar.notes')}</span>
            <textarea
              className="input cal-notes"
              rows={3}
              maxLength={4000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
        )}
        <ErrorNotice error={failure} />
      </form>
    </Dialog>
  )
}

/** 默认的开始时间：现在往后凑到下一个半点 */
function roundedNow() {
  const d = new Date()
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60)
  return d
}
