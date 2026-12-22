// 日历接口，见 docs/api/openapi.yaml 的 calendar 和 ADR-0023
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, del, post, put } from './client'

export type Recurrence = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly'
/** 「+」里的几种（像谷歌日历）：事件、任务、外出、专注时间、工作地点、生日。除了事件都只有自己看得到 */
export type EventKind = 'event' | 'task' | 'out_of_office' | 'focus' | 'working_location' | 'birthday'
/** 工作地点：办公室 / 在家 / 其他地点（自己写名字） */
export type LocationKind = 'office' | 'home' | 'other'
export type AttendeeResponse = 'pending' | 'accepted' | 'declined'
/** 我对这个事件的状态：organizer 是我自己建的 */
export type MyResponse = 'organizer' | AttendeeResponse
/** 提前多少分钟提醒：null 不提醒，0 准时 */
export type ReminderMinutes = number | null

export interface CalendarConversation {
  id: string
  kind: 'channel' | 'group' | 'dm' | 'self'
  /** 频道和小群的名字，私聊没有 */
  title: string | null
  /** 只有频道有 */
  teamId: string | null
}

export interface CalendarEvent {
  eventId: string
  /** 列表里是这一次的开始；按 id 查是第一次 */
  start: string
  end: string
  allDay: boolean
  title: string
  notes: string
  timeZone: string
  recurrence: Recurrence
  reminderMinutes: ReminderMinutes
  online: boolean
  conversation: CalendarConversation | null
  organizer: { id: string; displayName: string }
  /** 不含组织者。invited：明确邀请的；false 是会话里的成员，改事件时不能写进 attendeeIds（见 invitedOf）。comment：他开着外出 / 专注时间的自动拒绝时附上的话（可能是空字符串），自己回复的是 null */
  attendees: { userId: string; displayName: string; response: AttendeeResponse; comment?: string | null; invited?: boolean }[]
  myResponse: MyResponse
  /** 是不是组织者 */
  canEdit: boolean
  kind: EventKind
  /** 任务的这一次做完了没有 */
  done: boolean
  /** 外出、专注时间：盖住的会自动回不参加，附上 declineMessage */
  autoDecline: boolean
  declineMessage: string
  /** 专注时间：这段时间不推送通知 */
  muteNotifications: boolean
  locationKind: LocationKind | null
  locationName: string
}

/** 明确邀请的人（改事件时写回去的名单）。会话里没单独邀请的成员不算，写回去他们就变成正式邀请、退群后还看得到。旧服务器不带 invited，都算 */
export const invitedOf = (e: Pick<CalendarEvent, 'attendees'>) => e.attendees.filter((a) => a.invited !== false)

/** 只改起止时间、别的照原样写回去（PUT 要整个事件，漏了的字段服务器当成关掉） */
export function movedInput(e: CalendarEvent, start: Date, end: Date): CalendarEventInput {
  const input: CalendarEventInput = {
    title: e.title,
    notes: e.notes || undefined,
    start: start.toISOString(),
    end: end.toISOString(),
    allDay: e.allDay,
    timeZone: e.timeZone,
    recurrence: e.recurrence,
    reminderMinutes: e.reminderMinutes,
    online: e.online,
    conversationId: e.conversation?.id ?? null,
    attendeeIds: invitedOf(e).map((a) => a.userId),
  }
  if (e.kind === 'out_of_office' || e.kind === 'focus') {
    input.autoDecline = e.autoDecline
    input.declineMessage = e.declineMessage
  }
  if (e.kind === 'focus') input.muteNotifications = e.muteNotifications
  if (e.kind === 'working_location') {
    input.locationKind = e.locationKind ?? undefined
    input.locationName = e.locationName
  }
  return input
}

export interface CalendarEventInput {
  title: string
  notes?: string
  start: string
  end: string
  allDay: boolean
  timeZone: string
  recurrence: Recurrence
  reminderMinutes: ReminderMinutes
  online: boolean
  conversationId?: string | null
  attendeeIds: string[]
  /** 只在新建时有用，建了不能改 */
  kind?: EventKind
  autoDecline?: boolean
  declineMessage?: string
  muteNotifications?: boolean
  locationKind?: LocationKind
  locationName?: string
}

/** 所有日历查询共用这个开头：有变化（自己改了、WebSocket 的 calendar.changed）时整批作废重拉 */
export const calendarKey = ['calendar'] as const
export const calendarRangeKey = (from: string, to: string) => ['calendar', 'events', from, to] as const
export const calendarEventKey = (eventId: string) => ['calendar', 'event', eventId] as const

const fetchRange = (from: string, to: string) =>
  api<CalendarEvent[]>(`/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)

/** [from, to) 里的事件（最多 62 天），重复的已经由服务器展开 */
export function useCalendarEvents(from: string, to: string, enabled = true) {
  return useQuery({ queryKey: calendarRangeKey(from, to), queryFn: () => fetchRange(from, to), enabled })
}

/** 手机上的列表：几段连着的时间一起拉（每段最多 62 天），按顺序合起来 */
export function useCalendarRanges(ranges: { from: string; to: string }[]) {
  const results = useQueries({
    queries: ranges.map((r) => ({ queryKey: calendarRangeKey(r.from, r.to), queryFn: () => fetchRange(r.from, r.to) })),
  })
  return {
    events: results.flatMap((r) => r.data ?? []),
    isPending: results.some((r) => r.isPending),
    error: results.find((r) => r.error)?.error ?? null,
  }
}

export const fetchCalendarEvent = (eventId: string) => api<CalendarEvent>(`/api/calendar/events/${eventId}`)

/** 一个事件（整个系列，start / end 是第一次）。没有事件 id 时不查 */
export function useCalendarEvent(eventId: string | null, enabled = true) {
  return useQuery({
    queryKey: calendarEventKey(eventId ?? ''),
    queryFn: () => fetchCalendarEvent(eventId ?? ''),
    enabled: eventId !== null && enabled,
  })
}

/** 新建（没给 eventId）或修改（给了 eventId，整个系列） */
export function useSaveEvent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ eventId, input }: { eventId?: string; input: CalendarEventInput }) =>
      eventId
        ? put<CalendarEvent>(`/api/calendar/events/${eventId}`, input)
        : post<CalendarEvent>('/api/calendar/events', input),
    onSuccess: () => void client.invalidateQueries({ queryKey: calendarKey }),
  })
}

/** 取消事件（整个系列），只有组织者 */
export function useDeleteEvent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (eventId: string) => del(`/api/calendar/events/${eventId}`),
    onSuccess: () => void client.invalidateQueries({ queryKey: calendarKey }),
  })
}

/** 回复参加或不参加（可以再改） */
export function useRespondToEvent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ eventId, response }: { eventId: string; response: 'accepted' | 'declined' }) =>
      put<void>(`/api/calendar/events/${eventId}/response`, { response }),
    onSuccess: () => void client.invalidateQueries({ queryKey: calendarKey }),
  })
}

/** 任务的某一次打勾或取消（occurrenceStart 是列表里那一次的 start） */
export function useTaskDone() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ eventId, occurrenceStart, done }: { eventId: string; occurrenceStart: string; done: boolean }) =>
      put<void>(`/api/calendar/events/${eventId}/done`, { occurrenceStart, done }),
    // 先在已经拉到的列表里改掉，打勾马上看得到
    onMutate: ({ eventId, occurrenceStart, done }) => {
      client.setQueriesData<CalendarEvent[]>({ queryKey: [...calendarKey, 'events'] }, (list) =>
        list?.map((e) => (e.eventId === eventId && e.start === occurrenceStart ? { ...e, done } : e)),
      )
    },
    onSettled: () => void client.invalidateQueries({ queryKey: calendarKey }),
  })
}

/** 自己的日历设置：时区（浏览器报告的，没报告过是 null）、工作日（1 周一 … 7 周日）、上下班时刻 "09:00" */
export interface CalendarSettings {
  timeZone: string | null
  workDays: number[]
  workStart: string
  workEnd: string
}

/**
 * 同事的空闲忙碌：busyUntil 正在开会、几点结束；nextBusyAt 接下来 24 小时里下一个会几点开始。只有时间，没有标题。
 * outOfOfficeUntil / focusUntil：正在外出 / 专注时间里，到几点；locationKind / locationName：今天的工作地点
 */
export interface Availability extends CalendarSettings {
  busyUntil: string | null
  nextBusyAt: string | null
  outOfOfficeUntil: string | null
  focusUntil: string | null
  locationKind: LocationKind | null
  locationName: string | null
}

const settingsKey = [...calendarKey, 'settings'] as const

export function useCalendarSettings() {
  return useQuery({ queryKey: settingsKey, queryFn: () => api<CalendarSettings>('/api/calendar/settings') })
}

export function useSaveWorkHours() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (hours: Pick<CalendarSettings, 'workDays' | 'workStart' | 'workEnd'>) =>
      put<CalendarSettings>('/api/calendar/settings/work-hours', hours),
    onSuccess: (saved) => client.setQueryData(settingsKey, saved),
  })
}

/** 资料卡上同事的空闲忙碌、工作时间、时区。日历有变化（calendar.changed）时跟着刷新 */
export function useAvailability(userId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...calendarKey, 'availability', userId],
    queryFn: () => api<Availability>(`/api/calendar/availability/${userId}`),
    enabled,
  })
}

/** 这台设备的时区（Intl 的名字，比如 Asia/Kuala_Lumpur） */
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/**
 * 登录后对一下这台设备的时区：和存着的不一样（第一次、出差换了时区）才报告。同事的资料卡上显示当地时间，免打扰也按它算。
 * 报告失败不管，下次打开再报
 */
export function useReportTimeZone() {
  const zone = deviceTimeZone()
  const saved = useCalendarSettings().data
  const client = useQueryClient()
  const stale = saved !== undefined && saved.timeZone !== zone
  useQuery({
    queryKey: ['reportTimeZone', zone],
    queryFn: async () => {
      await put<void>('/api/calendar/settings/time-zone', { timeZone: zone })
      client.setQueryData<CalendarSettings>(settingsKey, (s) => (s ? { ...s, timeZone: zone } : s))
      return true
    },
    enabled: stale,
    staleTime: Infinity,
    retry: false,
  })
}
