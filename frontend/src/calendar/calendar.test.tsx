import type { QueryClient } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { calendarKey, type CalendarEvent } from '../api/calendar'
import type { Conversation, Me } from '../api/types'
import { handle } from '../chat/realtime'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { HOUR_PX } from './dates'

// jsdom 没有 showModal：补一个（加 open、关的时候发 close 事件）
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

// 日历页：周视图、详情、新建和修改、深链接、推送刷新、手机列表。假的「今天」是 2026-12-08（周二）上午 10:30

const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute)

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
}

const people = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: '王芳', email: 'wang@kunzz.example', avatarUrl: null, active: true },
  { id: 'u3', displayName: '李娜', email: 'li@kunzz.example', avatarUrl: null, active: true },
]

const dm: Conversation = {
  id: 'd1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
}

const event = (patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  eventId: 'e1',
  start: at(8, 14).toISOString(),
  end: at(8, 15).toISOString(),
  allDay: false,
  title: '周会',
  notes: '',
  timeZone: 'Asia/Shanghai',
  recurrence: 'none',
  reminderMinutes: 15,
  online: false,
  conversation: null,
  organizer: { id: 'u1', displayName: 'Ana' },
  attendees: [],
  myResponse: 'organizer',
  canEdit: true,
  kind: 'event',
  done: false,
  autoDecline: false,
  declineMessage: '',
  muteNotifications: false,
  locationKind: null,
  locationName: '',
  ...patch,
})

const invitedByWang = (patch: Partial<CalendarEvent> = {}) =>
  event({
    eventId: 'e2',
    title: '评审',
    start: at(9, 15).toISOString(),
    end: at(9, 16).toISOString(),
    organizer: { id: 'u2', displayName: '王芳' },
    attendees: [{ userId: 'u1', displayName: 'Ana', response: 'pending' }],
    myResponse: 'pending',
    canEdit: false,
    ...patch,
  })

interface Calls {
  method: string
  url: string
  body?: Record<string, unknown>
}

interface BackendOptions {
  chats?: Conversation[]
  error?: { status: number; body: unknown }
  series?: Record<string, CalendarEvent>
  /** 日历设置里的上班时间；不给时设置接口 404（默认 9 点） */
  workStart?: string
}

function backend(initial: CalendarEvent[], opts: BackendOptions = {}) {
  let events = initial
  const calls: Calls[] = []
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
    if (u.pathname.startsWith('/api/calendar') || u.pathname === '/api/chats' || u.pathname.endsWith('/calls')) {
      if (method !== 'GET' || u.pathname.startsWith('/api/calendar')) calls.push({ method, url, body })
    }
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats' && method === 'GET') return { status: 200, body: opts.chats ?? [] }
    if (url === '/api/chats' && method === 'POST') return { status: 200, body: { ...dm, id: 'new-chat', memberIds: ['u1', ...(body!.userIds as string[])] } }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/calendar/settings' && opts.workStart) {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
      return { status: 200, body: { timeZone, workDays: [1, 2, 3, 4, 5], workStart: opts.workStart, workEnd: '18:00' } }
    }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
      const ids = u.searchParams.get('ids')!.split(',')
      return { status: 200, body: people.filter((p) => ids.includes(p.id)) }
    }
    if (u.pathname === '/api/users') {
      const q = u.searchParams.get('query') ?? ''
      return { status: 200, body: people.filter((p) => p.id !== 'u1' && (p.displayName.includes(q) || p.email.includes(q))) }
    }
    if (u.pathname.endsWith('/calls') && method === 'POST') return { status: 503, body: { code: 'calls_unavailable' } }
    if (/\/calls\/active$/.test(u.pathname)) return { status: 204 }
    if (u.pathname === '/api/calendar/events' && method === 'GET') {
      const from = new Date(u.searchParams.get('from')!).getTime()
      const to = new Date(u.searchParams.get('to')!).getTime()
      return { status: 200, body: events.filter((e) => new Date(e.start).getTime() < to && new Date(e.end).getTime() > from) }
    }
    if (u.pathname === '/api/calendar/events' && method === 'POST') {
      if (opts.error) return opts.error
      return { status: 201, body: event({ eventId: 'new', ...(body as object) } as Partial<CalendarEvent>) }
    }
    const one = /^\/api\/calendar\/events\/([^/]+)(\/response|\/done)?$/.exec(u.pathname)
    if (one) {
      const found = (method === 'GET' && opts.series?.[one[1]]) || events.find((e) => e.eventId === one[1])
      if (!found) return { status: 404, body: { code: 'event_not_found' } }
      if (one[2] === '/done' && method === 'PUT') {
        events = events.map((e) => (e.eventId === found.eventId && e.start === body!.occurrenceStart ? { ...e, done: body!.done as boolean } : e))
        return { status: 204 }
      }
      if (one[2] && method === 'PUT') {
        events = events.map((e) => (e.eventId === found.eventId ? { ...e, myResponse: body!.response as CalendarEvent['myResponse'] } : e))
        return { status: 204 }
      }
      if (method === 'PUT') {
        if (opts.error) return opts.error
        events = events.map((e) => (e.eventId === found.eventId ? ({ ...e, ...(body as object) } as CalendarEvent) : e))
        return { status: 200, body: { ...found, ...(body as object) } }
      }
      if (method === 'DELETE') {
        events = events.filter((e) => e.eventId !== found.eventId)
        return { status: 204 }
      }
      return { status: 200, body: found }
    }
    if (url.startsWith('/api/conversations/') && url.includes('/messages')) {
      return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { handler, calls, setEvents: (next: CalendarEvent[]) => (events = next) }
}

const eventFetches = (fetchMock: ReturnType<typeof renderAt>['fetchMock']) =>
  fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/api/calendar/events?'))

const column = (day: number) => document.querySelector(`.cal-col[data-date="${at(day).getTime()}"]`) as HTMLElement

/** 在某一列的 y 像素处点一下（按下再抬起，没动） */
function pressAt(el: HTMLElement, y: number) {
  fireEvent.pointerDown(el, { clientX: 10, clientY: y, button: 0 })
  fireEvent.pointerUp(el, { clientX: 10, clientY: y })
}

// 电脑上左栏「今天」也列出今天的事件：找事件时只看主视图（手机上没有左栏）
const IN_VIEW = { selector: '.cal-main *, .cal-mobile *' }

/** 换视图：电脑上是顶部右边的「日 / 周 / 月 / 日程」，手机上是下拉 */
async function chooseView(option: RegExp) {
  const group = screen.queryByRole('radiogroup', { name: '视图' })
  if (group) {
    fireEvent.click(within(group).getByRole('radio', { name: option }))
    return
  }
  // 手机上还是下拉
  fireEvent.click(screen.getByRole('button', { name: /^视图/ }))
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

const setNow = (date: Date) => vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(date)

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  setNow(at(8, 10, 30))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('calendar week view', () => {
  it('shows the events of the week in their styles, today highlighted, with the rail entry current', async () => {
    const { handler } = backend([
      event(),
      invitedByWang(),
      event({ eventId: 'e3', title: '自己的提醒', start: at(10, 9).toISOString(), end: at(10, 9, 30).toISOString() }),
      invitedByWang({ eventId: 'e4', title: '不去的会', myResponse: 'declined', start: at(11, 9).toISOString(), end: at(11, 10).toISOString() }),
      event({ eventId: 'e5', title: '团建日', allDay: true, start: at(7).toISOString(), end: at(8).toISOString() }),
      event({
        eventId: 'e6',
        title: '我约的',
        start: at(11, 13).toISOString(),
        end: at(11, 14).toISOString(),
        attendees: [{ userId: 'u2', displayName: '王芳', response: 'accepted' }],
      }),
    ])
    const { fetchMock } = renderAt('/calendar', handler)

    expect(await screen.findByText('周会', IN_VIEW)).toBeInTheDocument()
    const rail = screen.getByRole('navigation', { name: '聊天和团队' })
    expect(within(rail).getByRole('link', { name: '日历' })).toHaveAttribute('aria-current', 'page')
    // 周一到周日七列，今天（8 号）高亮
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(7)
    expect(document.querySelector('.cal-day-head.is-today .cal-day-num')).toHaveTextContent('8')
    expect(document.querySelector('.cal-day-head')).toHaveTextContent('周一')
    // 样式：灰（自己的提醒）、虚线（没回复的邀请）、淡并划掉（不参加）、实心（有人的事件，包括自己组织的）
    expect(screen.getByText('周会', IN_VIEW).closest('.cal-ev')).toHaveClass('cal-tone-personal')
    expect(screen.getByText('自己的提醒').closest('.cal-ev')).toHaveClass('cal-tone-personal')
    expect(screen.getByText('评审').closest('.cal-ev')).toHaveClass('cal-tone-pending')
    expect(screen.getByText('不去的会').closest('.cal-ev')).toHaveClass('cal-tone-declined')
    expect(screen.getByText('我约的').closest('.cal-ev')).toHaveClass('cal-tone-solid')
    // 全天事件在日期下面那一条里
    expect(screen.getByRole('button', { name: '团建日' }).closest('.cal-allday-cell')).not.toBeNull()
    // 没回复的邀请，方块上有 参加 / 不参加（方块高 48px，放得下）
    expect(within(screen.getByText('评审').closest('.cal-ev') as HTMLElement).getByRole('button', { name: '参加' })).toBeInTheDocument()
    // 拉的是周一 0 点到下周一 0 点
    expect(eventFetches(fetchMock)[0]).toContain(`from=${encodeURIComponent(at(7).toISOString())}`)
    expect(eventFetches(fetchMock)[0]).toContain(`to=${encodeURIComponent(at(14).toISOString())}`)
  })

  it('draws the red now line only in today’s column', async () => {
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    const lines = document.querySelectorAll('.cal-now')
    expect(lines).toHaveLength(1)
    expect((lines[0] as HTMLElement).style.top).toBe(`${(10.5 * HOUR_PX).toString()}px`)
    expect(lines[0].closest('.cal-col')).toHaveClass('is-today')
  })

  it('moves the week and switches between week and day, keeping both in the address', async () => {
    const { handler } = backend([event()])
    const { router, fetchMock } = renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)

    fireEvent.click(screen.getByRole('button', { name: '下一段' }))
    await waitFor(() => expect(router.state.location.search).toBe('?date=2026-12-15'))
    await waitFor(() => expect(eventFetches(fetchMock).at(-1)).toContain(encodeURIComponent(at(14).toISOString())))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2026年12月')

    await chooseView(/^日$/)
    await waitFor(() => expect(router.state.location.search).toContain('view=day'))
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '今天' }))
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-08'))
    expect(await screen.findByText('周会', IN_VIEW)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '日' })).toBeChecked()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2026年12月8日')
  })

  it('opens the day view straight from the address', async () => {
    renderAt('/calendar?view=day&date=2026-12-09', backend([invitedByWang()]).handler)
    expect(await screen.findByText('评审')).toBeInTheDocument()
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(1)
    expect(document.querySelector('.cal-day-head')).toHaveTextContent('周三')
  })

  it('shows a ghost and a quick form for an empty slot, rounded down to 30 minutes, and saves with defaults', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    await screen.findByRole('button', { name: '新建事件' })
    pressAt(column(9), HOUR_PX * 14 + 30)

    const quick = await screen.findByRole('dialog', { name: '快速新建' })
    expect(screen.getByText('（无标题）')).toBeInTheDocument()
    expect(within(quick).getByText('12月9日 周三 · 14:30 – 15:00')).toBeInTheDocument()
    // 没写标题：和完整的表单一样提示，不发请求
    fireEvent.click(within(quick).getByRole('button', { name: '保存' }))
    expect(await within(quick).findByText('这里不能为空')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)

    fireEvent.change(within(quick).getByLabelText('标题'), { target: { value: '临时碰头' } })
    fireEvent.submit(within(quick).getByLabelText('标题').closest('form') as HTMLFormElement)
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeDefined())
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      title: '临时碰头',
      start: at(9, 14, 30).toISOString(),
      end: at(9, 15).toISOString(),
      allDay: false,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      recurrence: 'none',
      reminderMinutes: 15,
      online: false,
      conversationId: null,
      attendeeIds: [],
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '快速新建' })).not.toBeInTheDocument())
    expect(screen.queryByText('（无标题）')).not.toBeInTheDocument()
  })

  it('opens the full form prefilled from the quick form with 更多选项', async () => {
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    pressAt(column(9), HOUR_PX * 14 + 30)
    const quick = await screen.findByRole('dialog', { name: '快速新建' })
    fireEvent.change(within(quick).getByLabelText('标题'), { target: { value: '写了一半' } })
    fireEvent.click(within(quick).getByRole('button', { name: '更多选项' }))

    const dialog = await screen.findByRole('dialog', { name: '新建事件' })
    expect(within(dialog).getByLabelText('标题')).toHaveValue('写了一半')
    expect(within(dialog).getByLabelText('开始日期')).toHaveValue('2026-12-09')
    expect(within(dialog).getByLabelText('开始时间')).toHaveValue('14:30')
    expect(within(dialog).getByLabelText('结束时间')).toHaveValue('15:00')
    expect(screen.queryByRole('dialog', { name: '快速新建' })).not.toBeInTheDocument()
    expect(screen.queryByText('（无标题）')).not.toBeInTheDocument()
  })

  it('closes the quick form and the ghost on Esc and on a click outside', async () => {
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    pressAt(column(9), HOUR_PX * 14)
    await screen.findByRole('dialog', { name: '快速新建' })
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByText('（无标题）')).not.toBeInTheDocument())

    pressAt(column(9), HOUR_PX * 14)
    await screen.findByRole('dialog', { name: '快速新建' })
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '快速新建' })).not.toBeInTheDocument())
  })

  it('drag-selects a range snapped to 15 minutes, at least 15 minutes long', async () => {
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    const col = column(9)
    fireEvent.pointerDown(col, { clientX: 10, clientY: HOUR_PX * 10 + 3, button: 0 })
    fireEvent.pointerMove(col, { clientX: 10, clientY: HOUR_PX * 11 + 20 })
    // 拖的时候格子上有一块虚线的选区
    expect(document.querySelector('.cal-ghost')).not.toBeNull()
    fireEvent.pointerUp(col, { clientX: 10, clientY: HOUR_PX * 11 + 20 })
    const quick = await screen.findByRole('dialog', { name: '快速新建' })
    expect(within(quick).getByText('12月9日 周三 · 10:00 – 11:30')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })

    // 往上拖也行；动得很少时至少 15 分钟
    fireEvent.pointerDown(col, { clientX: 10, clientY: HOUR_PX * 10, button: 0 })
    fireEvent.pointerMove(col, { clientX: 10, clientY: HOUR_PX * 10 + 5 })
    fireEvent.pointerUp(col, { clientX: 10, clientY: HOUR_PX * 10 + 5 })
    expect(await screen.findByText('12月9日 周三 · 10:00 – 10:15')).toBeInTheDocument()
  })

  it('shows an event’s details when it is clicked, with recurrence, people and reminder', async () => {
    const weekly = event({
      recurrence: 'weekly',
      notes: '带上本周的数据',
      conversation: { id: 'g1', kind: 'group', title: '项目组', teamId: null },
      attendees: [
        { userId: 'u2', displayName: '王芳', response: 'accepted' },
        { userId: 'u3', displayName: '李娜', response: 'declined' },
      ],
    })
    renderAt('/calendar', backend([weekly]).handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))

    const dialog = await screen.findByRole('dialog', { name: '周会' })
    expect(within(dialog).getByText('每周二')).toBeInTheDocument()
    expect(within(dialog).getByText('王芳')).toBeInTheDocument()
    expect(within(dialog).getByText('李娜')).toBeInTheDocument()
    expect(within(dialog).getByText('带上本周的数据')).toBeInTheDocument()
    expect(within(dialog).getByText('15 分钟前')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: '项目组' })).toHaveAttribute('href', '/chat/c/g1')
    // 自己组织的：编辑和取消，没有参加 / 不参加
    expect(within(dialog).getByRole('button', { name: '编辑' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: '参加' })).not.toBeInTheDocument()
  })

  it('links a channel event to the channel in its team', async () => {
    const channelEvent = event({ conversation: { id: 'c9', kind: 'channel', title: 'general', teamId: 't1' } })
    renderAt('/calendar', backend([channelEvent]).handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    const dialog = await screen.findByRole('dialog', { name: '周会' })
    expect(within(dialog).getByRole('link', { name: '# general' })).toHaveAttribute('href', '/t/t1/c/c9')
  })
  it('opens scrolled so the 8:00 label sits just under the day bar', async () => {
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    expect((document.querySelector('.cal-grid') as HTMLElement).scrollTop).toBe(8 * HOUR_PX - 24)
  })

  it('names a direct chat after the other person in the details, without focusing the link', async () => {
    const meeting = event({ conversation: { id: 'd1', kind: 'dm', title: null, teamId: null } })
    renderAt('/calendar', backend([meeting], { chats: [dm] }).handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    const dialog = await screen.findByRole('dialog', { name: '周会' })
    expect(await within(dialog).findByRole('link', { name: '王芳' })).toHaveAttribute('href', '/chat/c/d1')
    expect(within(dialog).getByText('聊天')).toBeInTheDocument()
    expect(dialog).toHaveFocus()
  })

  it('falls back to the attendees, or the organizer, when the chat is not in my list', async () => {
    const mine = event({
      conversation: { id: 'x1', kind: 'dm', title: null, teamId: null },
      attendees: [{ userId: 'u3', displayName: '李娜', response: 'accepted' }],
    })
    renderAt('/calendar', backend([mine, invitedByWang({ conversation: { id: 'x2', kind: 'dm', title: null, teamId: null } })]).handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    expect(await within(await screen.findByRole('dialog', { name: '周会' })).findByRole('link', { name: '李娜' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    fireEvent.click(await screen.findByText('评审'))
    expect(await within(await screen.findByRole('dialog', { name: '评审' })).findByRole('link', { name: '王芳' })).toBeInTheDocument()
  })

  it('says 频道 over a channel link', async () => {
    const channelEvent = event({ conversation: { id: 'c9', kind: 'channel', title: 'general', teamId: 't1' } })
    renderAt('/calendar', backend([channelEvent]).handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    expect(within(await screen.findByRole('dialog', { name: '周会' })).getByText('频道')).toBeInTheDocument()
  })
})

describe('calendar replies', () => {
  it('accepts and declines an invitation, highlighting the current choice', async () => {
    const { handler, calls } = backend([invitedByWang()])
    renderAt('/calendar', handler)
    fireEvent.click(await screen.findByText('评审'))

    const dialog = await screen.findByRole('dialog', { name: '评审' })
    expect(within(dialog).getByText('王芳')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '参加' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ url: '/api/calendar/events/e2/response', body: { response: 'accepted' } }))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '参加' })).toHaveAttribute('aria-pressed', 'true'))

    fireEvent.click(within(dialog).getByRole('button', { name: '不参加' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT').at(-1)?.body).toEqual({ response: 'declined' }))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '不参加' })).toHaveAttribute('aria-pressed', 'true'))
  })

  it('answers straight from the block of a pending invitation', async () => {
    const { handler, calls } = backend([invitedByWang()])
    renderAt('/calendar', handler)
    const block = (await screen.findByText('评审')).closest('.cal-ev') as HTMLElement
    fireEvent.click(within(block).getByRole('button', { name: '不参加' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ response: 'declined' }))
    // 没打开详情
    expect(screen.queryByRole('dialog', { name: '评审' })).not.toBeInTheDocument()
  })
})

describe('calendar organizer actions', () => {
  it('edits the whole series from its first occurrence and saves with PUT', async () => {
    const series = event({ recurrence: 'weekly', start: at(1, 14).toISOString(), end: at(1, 15).toISOString() })
    // 列表里是展开后的 8 号这一次，按 id 查回来的是整个系列（第一次是 12-01）
    const { handler, calls } = backend([event({ recurrence: 'weekly' })], { series: { e1: series } })
    renderAt('/calendar', handler)
    // 这一周里看到的是 8 号这一次（接口展开的），详情里点编辑后表单用的是整个系列的第一次
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    fireEvent.click(within(await screen.findByRole('dialog', { name: '周会' })).getByRole('button', { name: '编辑' }))

    const form = await screen.findByRole('dialog', { name: '编辑事件' })
    expect(within(form).getByLabelText('标题')).toHaveValue('周会')
    expect(within(form).getByLabelText('开始日期')).toHaveValue('2026-12-01')
    expect(within(form).getByText('这是重复事件，修改会改整个系列。')).toBeInTheDocument()
    // 重复的选项按开始那天写：12-01 是周二、1 号
    expect(within(form).getByRole('option', { name: '每周二' })).toBeInTheDocument()
    expect(within(form).getByRole('option', { name: '每月 1 日' })).toBeInTheDocument()

    fireEvent.change(within(form).getByLabelText('标题'), { target: { value: '周会（改）' } })
    fireEvent.click(within(form).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ url: '/api/calendar/events/e1' }))
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.body).toMatchObject({ title: '周会（改）', recurrence: 'weekly', start: at(1, 14).toISOString() })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑事件' })).not.toBeInTheDocument())
  })

  /** 打开「周会」的编辑表单 */
  async function openEditor(title = '周会', form = '编辑事件') {
    fireEvent.click(await screen.findByText(title, IN_VIEW))
    fireEvent.click(within(await screen.findByRole('dialog', { name: title })).getByRole('button', { name: '编辑' }))
    return screen.findByRole('dialog', { name: form })
  }
  /** 改标题、保存，返回 PUT 的内容 */
  async function rename(form: HTMLElement, calls: Calls[]) {
    fireEvent.change(within(form).getByLabelText('标题'), { target: { value: '改过的' } })
    fireEvent.click(within(form).getByRole('button', { name: /^(保存|发送邀请)$/ }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    return calls.find((c) => c.method === 'PUT')!.body!
  }

  it('changing the title does not turn members of the chat into invited people', async () => {
    const { handler, calls } = backend([
      event({
        conversation: { id: 'g1', kind: 'group', title: '小群', teamId: null },
        attendees: [
          { userId: 'u2', displayName: '王芳', response: 'pending', invited: false },
          { userId: 'u3', displayName: '李娜', response: 'accepted', invited: true },
        ],
      }),
    ])
    renderAt('/calendar', handler)
    expect((await rename(await openEditor(), calls)).attendeeIds).toEqual(['u3'])
  })

  it('changing the title keeps the time and the time zone of an event made elsewhere', async () => {
    const { handler, calls } = backend([event({ recurrence: 'weekly', timeZone: 'America/New_York' })])
    renderAt('/calendar', handler)
    expect(await rename(await openEditor(), calls)).toMatchObject({
      timeZone: 'America/New_York',
      start: at(8, 14).toISOString(),
      end: at(8, 15).toISOString(),
    })
  })

  it('an all-day event made elsewhere shows its own days, and new days start at midnight there', async () => {
    // 纽约的 12-09 全天：UTC 05:00 到第二天 05:00
    const { handler, calls } = backend([event({ allDay: true, timeZone: 'America/New_York', start: '2026-12-09T05:00:00.000Z', end: '2026-12-10T05:00:00.000Z' })])
    renderAt('/calendar?event=e1', handler)
    fireEvent.click(within(await screen.findByRole('dialog', { name: '周会' })).getByRole('button', { name: '编辑' }))
    const form = await screen.findByRole('dialog', { name: '编辑事件' })
    expect(within(form).getByLabelText('开始日期')).toHaveValue('2026-12-09')
    expect(within(form).getByLabelText('结束日期')).toHaveValue('2026-12-09')
    fireEvent.change(within(form).getByLabelText('开始日期'), { target: { value: '2026-12-10' } })
    expect(await rename(form, calls)).toMatchObject({
      timeZone: 'America/New_York',
      start: '2026-12-10T05:00:00.000Z',
      end: '2026-12-11T05:00:00.000Z',
    })
  })

  it('asks before cancelling, then deletes', async () => {
    const { handler, calls } = backend([event()])
    renderAt('/calendar', handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    const details = await screen.findByRole('dialog', { name: '周会' })
    fireEvent.click(within(details).getByRole('button', { name: '取消事件' }))

    const confirm = await screen.findByRole('dialog', { name: '取消这个事件？' })
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(within(confirm).getByRole('button', { name: '取消事件' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/calendar/events/e1'))
    await waitFor(() => expect(screen.queryByText('周会', IN_VIEW)).not.toBeInTheDocument())
  })

  it('says the whole series goes when cancelling a repeating event', async () => {
    renderAt('/calendar', backend([event({ recurrence: 'daily' })]).handler)
    fireEvent.click((await screen.findAllByText('周会', IN_VIEW))[0])
    fireEvent.click(within(await screen.findByRole('dialog', { name: '周会' })).getByRole('button', { name: '取消事件' }))
    expect(await screen.findByText(/取消会取消整个系列/)).toBeInTheDocument()
  })
})

describe('calendar new event dialog', () => {
  async function openNew() {
    fireEvent.click(await screen.findByRole('button', { name: '新建事件' }))
    return screen.findByRole('dialog', { name: '新建事件' })
  }

  async function invite(dialog: HTMLElement, name: string) {
    fireEvent.change(within(dialog).getByLabelText('邀请同事'), { target: { value: name } })
    fireEvent.click(await within(dialog).findByRole('button', { name: new RegExp(name) }))
  }

  it('says 保存 without invitees and 发送邀请 once somebody is invited', async () => {
    renderAt('/calendar', backend([]).handler)
    const dialog = await openNew()
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeInTheDocument()
    // 默认提醒 15 分钟前，重复是不重复
    expect(within(dialog).getByLabelText('提醒')).toHaveValue('15')
    expect(within(dialog).getByLabelText('重复')).toHaveValue('none')

    await invite(dialog, '王芳')
    // 选了人：框清空，光标还在框里，接着请下一个
    expect(within(dialog).getByLabelText('邀请同事')).toHaveValue('')
    expect(within(dialog).getByLabelText('邀请同事')).toHaveFocus()
    expect(within(dialog).getByRole('button', { name: '发送邀请' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: '保存' })).not.toBeInTheDocument()
    // 取消邀请，又变回保存
    fireEvent.click(within(dialog).getByRole('button', { name: '不选 王芳' }))
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeInTheDocument()
  })

  it('sends the event with the browser time zone, repeat, reminder, notes and invitees', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    const dialog = await openNew()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '站会' } })
    fireEvent.change(within(dialog).getByLabelText('开始日期'), { target: { value: '2026-12-09' } })
    fireEvent.change(within(dialog).getByLabelText('开始时间'), { target: { value: '09:00' } })
    fireEvent.change(within(dialog).getByLabelText('重复'), { target: { value: 'weekdays' } })
    fireEvent.change(within(dialog).getByLabelText('提醒'), { target: { value: '5' } })
    fireEvent.change(within(dialog).getByLabelText('备注'), { target: { value: '  讲进度  ' } })
    await invite(dialog, '李娜')
    fireEvent.click(within(dialog).getByRole('button', { name: '发送邀请' }))

    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url === '/api/calendar/events')).toBeDefined())
    const body = calls.find((c) => c.url === '/api/calendar/events' && c.method === 'POST')!.body!
    expect(body).toEqual({
      kind: 'event',
      title: '站会',
      notes: '讲进度',
      start: at(9, 9).toISOString(),
      // 改开始时间，结束跟着挪：保持 30 分钟
      end: at(9, 9, 30).toISOString(),
      allDay: false,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      recurrence: 'weekdays',
      reminderMinutes: 5,
      online: false,
      conversationId: null,
      attendeeIds: ['u3'],
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '新建事件' })).not.toBeInTheDocument())
  })

  it('sends an all-day event from midnight to the midnight after the last day', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    const dialog = await openNew()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '团建' } })
    fireEvent.click(within(dialog).getByRole('switch', { name: '全天' }))
    fireEvent.change(within(dialog).getByLabelText('开始日期'), { target: { value: '2026-12-10' } })
    fireEvent.change(within(dialog).getByLabelText('结束日期'), { target: { value: '2026-12-11' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/calendar/events')).toBe(true))
    const body = calls.find((c) => c.method === 'POST')!.body!
    expect(body).toMatchObject({ allDay: true, start: at(10).toISOString(), end: at(12).toISOString() })
  })

  it('opens a chat first for an online meeting with only people, then saves the event on it', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    const dialog = await openNew()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '线上评审' } })
    await invite(dialog, '王芳')
    await invite(dialog, '李娜')
    fireEvent.click(within(dialog).getByRole('switch', { name: /线上会议/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: '发送邀请' }))

    await waitFor(() => expect(calls.find((c) => c.url === '/api/calendar/events' && c.method === 'POST')).toBeDefined())
    const order = calls.map((c) => `${c.method} ${c.url}`)
    expect(order.indexOf('POST /api/chats')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('POST /api/chats')).toBeLessThan(order.indexOf('POST /api/calendar/events'))
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/chats')?.body).toEqual({ userIds: ['u2', 'u3'] })
    expect(calls.find((c) => c.url === '/api/calendar/events' && c.method === 'POST')?.body).toMatchObject({
      online: true,
      conversationId: 'new-chat',
      attendeeIds: ['u2', 'u3'],
    })
  })

  it('uses the chosen chat for an online meeting without opening another one, and invites the person in it', async () => {
    const { handler, calls } = backend([], { chats: [dm] })
    renderAt('/calendar', handler)
    const dialog = await openNew()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '和王芳对一下' } })
    await waitFor(() => expect(within(dialog).getByRole('option', { name: '王芳' })).toBeInTheDocument())
    fireEvent.change(within(dialog).getByLabelText('频道或聊天'), { target: { value: 'd1' } })
    fireEvent.click(within(dialog).getByRole('switch', { name: /线上会议/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: '发送邀请' }))
    await waitFor(() => expect(calls.find((c) => c.url === '/api/calendar/events' && c.method === 'POST')).toBeDefined())
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/chats')).toBe(false)
    // 选了私聊：对方自动加进邀请名单，收得到邀请
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ online: true, conversationId: 'd1', attendeeIds: ['u2'] })
  })

  it('shows field errors without calling the server', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    const dialog = await openNew()
    // 没写标题
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText('这里不能为空')).toBeInTheDocument()
    // 结束日期早于开始日期（结束时间早于开始时间不算错，那是第二天）
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '会' } })
    fireEvent.change(within(dialog).getByLabelText('开始时间'), { target: { value: '15:00' } })
    fireEvent.change(within(dialog).getByLabelText('结束日期'), { target: { value: '2026-12-07' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText('结束要晚于开始')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('结束时间')).toHaveAttribute('aria-invalid', 'true')
    // 改了时间，提示先收起来，保存时再查
    fireEvent.change(within(dialog).getByLabelText('结束时间'), { target: { value: '16:00' } })
    expect(within(dialog).queryByText('结束要晚于开始')).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('结束日期')).toHaveValue('2026-12-08')
    // 线上会议没有人也没有会话
    fireEvent.click(within(dialog).getByRole('switch', { name: /线上会议/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText(/线上会议要邀请至少一个同事/)).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('shows the field errors the server sends back and keeps the form open', async () => {
    const { handler } = backend([], {
      error: { status: 400, body: { code: 'validation_failed', message: 'x', fields: { attendeeIds: 'unknown_user', title: 'length' } } },
    })
    renderAt('/calendar', handler)
    const dialog = await openNew()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '会' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText('有的人找不到，或者已经离职')).toBeInTheDocument()
    expect(within(dialog).getByText('长度不对')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '新建事件' })).toBeInTheDocument()
  })
})

describe('calendar event times', () => {
  async function openNew() {
    fireEvent.click(await screen.findByRole('button', { name: '新建事件' }))
    return screen.findByRole('dialog', { name: '新建事件' })
  }
  const value = (dialog: HTMLElement, label: string) => (within(dialog).getByLabelText(label) as HTMLInputElement).value
  /** 等日历设置（上班时间）拉到 */
  const settingsLoaded = (client: QueryClient) => waitFor(() => expect(client.getQueryData([...calendarKey, 'settings'])).toBeDefined())

  it('lays out start and end in two rows with the weekday, and the end date cannot go before the start', async () => {
    renderAt('/calendar', backend([]).handler)
    const dialog = await openNew()
    // 今天 10:30：默认下一个半点开始，半小时
    expect(value(dialog, '开始日期')).toBe('2026-12-08')
    expect(value(dialog, '开始时间')).toBe('11:00')
    expect(value(dialog, '结束日期')).toBe('2026-12-08')
    expect(value(dialog, '结束时间')).toBe('11:30')
    expect(within(dialog).getAllByText('12月8日 周二')).toHaveLength(2)
    expect(within(dialog).getByLabelText('结束日期')).toHaveAttribute('min', '2026-12-08')
    fireEvent.change(within(dialog).getByLabelText('开始日期'), { target: { value: '2027-01-04' } })
    // 不是今年的带上年；结束日期跟着挪
    expect(within(dialog).getAllByText('2027年1月4日 周一')).toHaveLength(2)
    expect(within(dialog).getByLabelText('结束日期')).toHaveAttribute('min', '2027-01-04')
  })

  it('lists end times with how long the event would be, past midnight as 次日, and saves the next-day choice', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    const dialog = await openNew()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '通宵' } })
    fireEvent.click(within(dialog).getByLabelText('结束时间'))
    const list = await screen.findByRole('listbox', { name: '选结束时间' })
    const options = within(list).getAllByRole('option')
    expect(options).toHaveLength(96)
    expect(options[0]).toHaveTextContent('11:15（15 分钟）')
    expect(within(list).getByRole('option', { name: '11:30（30 分钟）' })).toHaveAttribute('aria-selected', 'true')
    expect(within(list).getByRole('option', { name: '12:00（1 小时）' })).toBeInTheDocument()
    expect(within(list).getByRole('option', { name: '12:30（1 小时 30 分钟）' })).toBeInTheDocument()
    expect(options.at(-1)).toHaveTextContent('11:00（次日 · 24 小时）')
    fireEvent.click(within(list).getByRole('option', { name: '01:00（次日 · 14 小时）' }))
    expect(screen.queryByRole('listbox', { name: '选结束时间' })).not.toBeInTheDocument()
    expect(value(dialog, '结束日期')).toBe('2026-12-09')
    expect(value(dialog, '结束时间')).toBe('01:00')
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeDefined())
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ start: at(8, 11).toISOString(), end: at(9, 1).toISOString() })
  })

  it('the start list has every 15 minutes, 24-hour, with the current time picked', async () => {
    renderAt('/calendar', backend([]).handler)
    const dialog = await openNew()
    fireEvent.keyDown(within(dialog).getByLabelText('开始时间'), { key: 'ArrowDown' })
    const list = await screen.findByRole('listbox', { name: '选开始时间' })
    const options = within(list).getAllByRole('option')
    expect(options).toHaveLength(96)
    expect(options[0]).toHaveTextContent('00:00')
    expect(options[1]).toHaveTextContent('00:15')
    expect(options.at(-1)).toHaveTextContent('23:45')
    expect(within(list).getByRole('option', { name: '11:00' })).toHaveAttribute('aria-selected', 'true')
    // 指着现在的值；往下一个，回车选上
    expect(within(dialog).getByLabelText('开始时间')).toHaveAttribute('aria-activedescendant', options[44].id)
    fireEvent.keyDown(within(dialog).getByLabelText('开始时间'), { key: 'ArrowDown' })
    fireEvent.keyDown(within(dialog).getByLabelText('开始时间'), { key: 'Enter' })
    expect(value(dialog, '开始时间')).toBe('11:15')
    expect(value(dialog, '结束时间')).toBe('11:45')
  })

  it('reads typed times like 3pm on Enter and moves the end along, keeping the length', async () => {
    renderAt('/calendar', backend([]).handler)
    const dialog = await openNew()
    // 先把结束改成 12:00：一个小时
    fireEvent.change(within(dialog).getByLabelText('结束时间'), { target: { value: '12:00' } })
    const start = within(dialog).getByLabelText('开始时间')
    fireEvent.change(start, { target: { value: '3pm' } })
    // 还没回车：没生效
    expect(value(dialog, '结束时间')).toBe('12:00')
    fireEvent.keyDown(start, { key: 'Enter' })
    expect(value(dialog, '开始时间')).toBe('15:00')
    expect(value(dialog, '结束时间')).toBe('16:00')
    // 中文的也认，离开输入框时生效
    fireEvent.change(start, { target: { value: '下午3点半' } })
    fireEvent.blur(start)
    expect(value(dialog, '开始时间')).toBe('15:30')
    expect(value(dialog, '结束时间')).toBe('16:30')
    // 结束打得比开始早：是第二天
    const end = within(dialog).getByLabelText('结束时间')
    fireEvent.change(end, { target: { value: '9' } })
    fireEvent.keyDown(end, { key: 'Enter' })
    expect(value(dialog, '结束时间')).toBe('09:00')
    expect(value(dialog, '结束日期')).toBe('2026-12-09')
  })

  it('puts back the old time and says how to write it when the typing makes no sense', async () => {
    renderAt('/calendar', backend([]).handler)
    const dialog = await openNew()
    const start = within(dialog).getByLabelText('开始时间')
    fireEvent.change(start, { target: { value: 'abc' } })
    fireEvent.blur(start)
    expect(value(dialog, '开始时间')).toBe('11:00')
    expect(within(dialog).getByText('没看懂这个时间，可以写 14:30 或 下午3点')).toBeInTheDocument()
    expect(start).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(start, { target: { value: '14:00' } })
    expect(within(dialog).queryByText(/没看懂这个时间/)).not.toBeInTheDocument()
    expect(value(dialog, '开始时间')).toBe('14:00')
  })

  it('keeps the length when the start time is cleared for a moment while typing', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    const dialog = await openNew()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '长会' } })
    fireEvent.change(within(dialog).getByLabelText('结束时间'), { target: { value: '13:00' } })
    const start = within(dialog).getByLabelText('开始时间')
    fireEvent.change(start, { target: { value: '' } })
    fireEvent.change(start, { target: { value: '14:00' } })
    expect(value(dialog, '结束时间')).toBe('16:00')
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeDefined())
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ start: at(8, 14).toISOString(), end: at(8, 16).toISOString() })
  })

  it('turning all-day off starts at the usual time for that day, for half an hour', async () => {
    const { client } = renderAt('/calendar', backend([], { workStart: '08:30' }).handler)
    await settingsLoaded(client)
    const dialog = await openNew()
    fireEvent.click(within(dialog).getByRole('switch', { name: '全天' }))
    expect(within(dialog).queryByLabelText('开始时间')).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('开始日期'), { target: { value: '2026-12-15' } })
    fireEvent.click(within(dialog).getByRole('switch', { name: '全天' }))
    expect(value(dialog, '开始日期')).toBe('2026-12-15')
    expect(value(dialog, '开始时间')).toBe('08:30')
    expect(value(dialog, '结束时间')).toBe('09:00')
    // 今天：下一个半点
    fireEvent.click(within(dialog).getByRole('switch', { name: '全天' }))
    fireEvent.change(within(dialog).getByLabelText('开始日期'), { target: { value: '2026-12-08' } })
    fireEvent.click(within(dialog).getByRole('switch', { name: '全天' }))
    expect(value(dialog, '开始时间')).toBe('11:00')
    expect(value(dialog, '结束时间')).toBe('11:30')
  })

  it('新建事件 and C start on the day being looked at, at the start of work', async () => {
    renderAt('/calendar?date=2026-12-15', backend([]).handler)
    let dialog = await openNew()
    expect(value(dialog, '开始日期')).toBe('2026-12-15')
    expect(value(dialog, '开始时间')).toBe('09:00')
    expect(value(dialog, '结束时间')).toBe('09:30')
    expect(within(dialog).getAllByText('12月15日 周二')).toHaveLength(2)
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '新建事件' })).not.toBeInTheDocument())

    fireEvent.keyDown(document.body, { key: 'c' })
    dialog = await screen.findByRole('dialog', { name: '新建事件' })
    expect(value(dialog, '开始日期')).toBe('2026-12-15')
    expect(value(dialog, '开始时间')).toBe('09:00')
  })

  it('on the phone the + starts on the day being looked at', async () => {
    stubViewport(true)
    const { client } = renderAt('/calendar?view=day&date=2026-12-15', backend([], { workStart: '10:00' }).handler)
    await settingsLoaded(client)
    fireEvent.click(await screen.findByRole('button', { name: '新建事件' }))
    fireEvent.click(screen.getByText('事件', { selector: '.cal-fab-label' }))
    const dialog = await screen.findByRole('dialog', { name: '新建事件' })
    expect(value(dialog, '开始日期')).toBe('2026-12-15')
    expect(value(dialog, '开始时间')).toBe('10:00')
  })

  it('tapping a day in the phone month opens a timed event on that day', async () => {
    stubViewport(true)
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '2026年12月，选日期' })
    fireEvent.click(document.querySelector(`.cal-month-cell[data-date="${at(15).getTime()}"]`) as HTMLElement)
    const dialog = await screen.findByRole('dialog', { name: '新建事件' })
    expect(within(dialog).getByRole('switch', { name: '全天' })).not.toBeChecked()
    expect(value(dialog, '开始日期')).toBe('2026-12-15')
    expect(value(dialog, '开始时间')).toBe('09:00')
    expect(value(dialog, '结束时间')).toBe('09:30')
  })

  it('on the phone the time boxes are read-only and open a list from the bottom', async () => {
    stubViewport(true)
    renderAt('/calendar?view=day', backend([]).handler)
    fireEvent.click(await screen.findByRole('button', { name: '新建事件' }))
    fireEvent.click(screen.getByText('事件', { selector: '.cal-fab-label' }))
    const dialog = await screen.findByRole('dialog', { name: '新建事件' })
    const start = within(dialog).getByLabelText('开始时间')
    expect(start).toHaveAttribute('readonly')
    fireEvent.click(start)
    const sheet = await screen.findByRole('dialog', { name: '选开始时间' })
    expect(within(sheet).getAllByRole('button')).toHaveLength(96)
    expect(within(sheet).getByRole('button', { name: '11:00' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(sheet).getByRole('button', { name: '15:00' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '选开始时间' })).not.toBeInTheDocument())
    expect(value(dialog, '开始时间')).toBe('15:00')
    expect(value(dialog, '结束时间')).toBe('15:30')

    // 结束时间的列表写着多长
    fireEvent.click(within(dialog).getByLabelText('结束时间'))
    const ends = await screen.findByRole('dialog', { name: '选结束时间' })
    fireEvent.click(within(ends).getByRole('button', { name: '17:00（2 小时）' }))
    await waitFor(() => expect(value(dialog, '结束时间')).toBe('17:00'))
  })
})

describe('calendar online meetings', () => {
  const meeting = (patch: Partial<CalendarEvent> = {}) =>
    event({
      title: '线上周会',
      start: at(8, 11).toISOString(),
      end: at(8, 12).toISOString(),
      online: true,
      conversation: { id: 'd1', kind: 'dm', title: null, teamId: null },
      attendees: [{ userId: 'u2', displayName: '王芳', response: 'accepted' }],
      ...patch,
    })

  async function details() {
    fireEvent.click(await screen.findByText('线上周会', IN_VIEW))
    return screen.findByRole('dialog', { name: '线上周会' })
  }

  it('has no join button on the grid more than 5 minutes before the start, but the details still do', async () => {
    setNow(at(8, 10, 54))
    renderAt('/calendar', backend([meeting()]).handler)
    expect(screen.queryByRole('button', { name: '加入' })).not.toBeInTheDocument()
    const dialog = await details()
    expect(within(dialog).getByRole('button', { name: '加入' })).toBeInTheDocument()
    // 方块上还是没有，只有详情里这一个
    expect(screen.getAllByRole('button', { name: '加入' })).toHaveLength(1)
  })

  it('joins the call in the meeting’s chat from 5 minutes before, using the same call path as the chat header', async () => {
    setNow(at(8, 10, 56))
    const { handler, calls } = backend([meeting()])
    renderAt('/calendar', handler)
    const dialog = await details()
    // 方块上和详情里各有一个
    expect(screen.getAllByRole('button', { name: '加入' })).toHaveLength(2)
    fireEvent.click(within(dialog).getByRole('button', { name: '加入' }))
    await waitFor(() => expect(calls.find((c) => c.url === '/api/conversations/d1/calls')).toMatchObject({ method: 'POST', body: { kind: 'video' } }))
    // 服务器还没开通通话时的原因照常显示
    expect(await screen.findByText('通话功能还没开通，请联系管理员。')).toBeInTheDocument()
  })

  it('still has the join button while the meeting runs over its planned end', async () => {
    setNow(at(8, 12, 0))
    renderAt('/calendar', backend([meeting({ end: at(8, 12, 30).toISOString() })]).handler)
    await screen.findByText('线上周会', IN_VIEW)
    expect(screen.getAllByRole('button', { name: '加入' }).length).toBeGreaterThan(0)
  })

  it('has no join button after the end time', async () => {
    setNow(at(8, 12, 1))
    renderAt('/calendar', backend([meeting()]).handler)
    fireEvent.click(await screen.findByText('线上周会', IN_VIEW))
    await screen.findByRole('dialog', { name: '线上周会' })
    expect(screen.queryByRole('button', { name: '加入' })).not.toBeInTheDocument()
  })
})

describe('calendar deep link', () => {
  it('opens the details of ?event= from the week that is showing', async () => {
    renderAt('/calendar?event=e1', backend([event()]).handler)
    expect(await screen.findByRole('dialog', { name: '周会' })).toBeInTheDocument()
  })

  it('looks the event up by id when it is outside the week on screen, and moves to its day', async () => {
    const later = event({ eventId: 'e9', title: '年会', start: at(28, 18).toISOString(), end: at(28, 21).toISOString() })
    const { router } = renderAt('/calendar?event=e9', backend([later]).handler)
    expect(await screen.findByRole('dialog', { name: '年会' })).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-28'))
    expect(router.state.location.search).toContain('event=e9')
  })

  it('says so when the event is gone, and clears it from the address on close', async () => {
    const { router } = renderAt('/calendar?event=gone', backend([]).handler)
    const note = await screen.findByText('这个事件不存在，或者已经被取消了。')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(within(note.closest('p') as HTMLElement).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(router.state.location.search).not.toContain('event='))
  })

  it('puts ?event= in the address when an event is opened and takes it out on close', async () => {
    const { router } = renderAt('/calendar', backend([event()]).handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    const dialog = await screen.findByRole('dialog', { name: '周会' })
    expect(router.state.location.search).toContain('event=e1')
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(router.state.location.search).not.toContain('event='))
  })
})

describe('calendar live updates', () => {
  it('reloads the calendar when the server says an event changed', async () => {
    const { handler, setEvents } = backend([event()])
    const { client, fetchMock } = renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    const before = eventFetches(fetchMock).length

    setEvents([event(), event({ eventId: 'e7', title: '临时会', start: at(9, 9).toISOString(), end: at(9, 10).toISOString() })])
    handle(client, 'u1', { type: 'calendar.changed', conversationId: null, seq: null, occurredAt: '2026-12-08T02:30:00Z', data: { eventId: 'e7' } })

    expect(await screen.findByText('临时会')).toBeInTheDocument()
    expect(eventFetches(fetchMock).length).toBeGreaterThan(before)
  })
})

describe('calendar on the phone', () => {
  it('lists the next weeks by day, with 今天 and 明天, under a bottom bar that has the calendar tab', async () => {
    stubViewport(true)
    const { handler } = backend([
      event({ start: at(8, 14).toISOString(), end: at(8, 15).toISOString() }),
      invitedByWang(),
      event({ eventId: 'e8', title: '远一点的会', start: at(14, 9).toISOString(), end: at(14, 10).toISOString() }),
    ])
    renderAt('/calendar?view=agenda', handler)

    // 「今天」那一行没事件也先列出来，要等事件到了再看
    expect(await screen.findByText('周会', IN_VIEW)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '今天' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '明天' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '12月14日 周一' })).toBeInTheDocument()
    expect(screen.getByText('周会', IN_VIEW)).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '主导航' })
    expect(within(nav).getByRole('link', { name: '日历' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 1, name: '日历' })).toBeInTheDocument()
  })

  it('answers an invitation right in the list and creates events from the + button', async () => {
    stubViewport(true)
    const { handler, calls } = backend([invitedByWang()])
    renderAt('/calendar?view=agenda', handler)
    const item = (await screen.findByText('评审')).closest('li') as HTMLElement
    fireEvent.click(within(item).getByRole('button', { name: '参加' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ response: 'accepted' }))

    // 右下角的 + 先往上展开几种（和谷歌一样的顺序），点「事件」才新建
    fireEvent.click(screen.getByRole('button', { name: '新建事件' }))
    const menu = screen.getByRole('list', { name: '新建的种类' })
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['生日', '工作地点', '专注时间', '外出', '任务', '事件'])
    expect(screen.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(within(menu).getByRole('button', { name: '事件' }))
    expect(await screen.findByRole('dialog', { name: '新建事件' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '新建的种类' })).not.toBeInTheDocument()
  })

  it('shows the other person’s name under a direct chat event in the list', async () => {
    stubViewport(true)
    const meeting = event({ start: at(8, 14).toISOString(), conversation: { id: 'd1', kind: 'dm', title: null, teamId: null } })
    renderAt('/calendar?view=agenda', backend([meeting], { chats: [dm] }).handler)
    const item = (await screen.findByText('周会', IN_VIEW)).closest('li') as HTMLElement
    expect(await within(item).findByText('王芳')).toHaveClass('cal-agenda-meta')
  })

  it('scrolls on without buttons like Google: four weeks before and after are there, reaching an end loads four more', async () => {
    // jsdom 没有 IntersectionObserver：记下观察的是哪个标记，测试里手动「滑到」它
    const watching: { target: Element; callback: IntersectionObserverCallback }[] = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        callback: IntersectionObserverCallback
        constructor(callback: IntersectionObserverCallback) {
          this.callback = callback
        }
        observe(target: Element) {
          watching.push({ target, callback: this.callback })
        }
        disconnect() {
          for (let i = watching.length - 1; i >= 0; i--) if (watching[i].callback === this.callback) watching.splice(i, 1)
        }
      },
    )
    const reach = (index: 0 | 1) => {
      const target = document.querySelectorAll('.cal-sentinel')[index]
      const hit = watching.find((w) => w.target === target)
      if (!hit) throw new Error('没有在观察这个标记')
      hit.callback([{ target, isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
    }
    stubViewport(true)
    const { handler } = backend([event({ eventId: 'e8', title: '一月的会', start: new Date(2027, 0, 20, 9).toISOString(), end: new Date(2027, 0, 20, 10).toISOString() })])
    const { fetchMock } = renderAt('/calendar?view=agenda', handler)
    // 没有按钮，没有空周的行，没有「接下来几周没有事件。」：只有今天（没有事件）
    expect(await screen.findByRole('region', { name: '今天' })).toHaveTextContent('没有事件')
    expect(screen.queryByRole('button', { name: /看更/ })).not.toBeInTheDocument()
    expect(screen.queryByText('接下来几周没有事件。')).not.toBeInTheDocument()
    expect(screen.queryByText(/12月14日 – 20日/)).not.toBeInTheDocument()

    // 日程是今天往前 4 周、往后 4 周两段
    const chunks = () => eventFetches(fetchMock)
    await waitFor(() => expect(chunks()).toHaveLength(2))
    expect(chunks().map((u) => new URL(u, 'http://x').searchParams.get('from'))).toEqual([
      new Date(2026, 10, 10).toISOString(),
      at(8).toISOString(),
    ])

    // 滑到底：接着拉后面 4 周
    await waitFor(() => reach(1))
    await waitFor(() => expect(chunks()).toHaveLength(3))
    expect(chunks()[2]).toContain(`from=${encodeURIComponent(new Date(2027, 0, 5).toISOString())}`)
    expect(await screen.findByText('一月的会')).toBeInTheDocument()
    // 滑到顶：再往前拉 4 周
    await waitFor(() => reach(0))
    await waitFor(() => expect(chunks()).toHaveLength(4))
    expect(chunks()[3]).toContain(`from=${encodeURIComponent(new Date(2026, 9, 13).toISOString())}`)

    // 往后最多拉半年（6 段）：拉满了就不再看底下，顶上照样能往前拉
    for (let n = 5; n <= 8; n++) {
      await waitFor(() => reach(1))
      await waitFor(() => expect(chunks()).toHaveLength(n))
    }
    const bottom = document.querySelectorAll('.cal-sentinel')[1]
    await waitFor(() => expect(watching.some((w) => w.target === document.querySelectorAll('.cal-sentinel')[0])).toBe(true))
    expect(watching.some((w) => w.target === bottom)).toBe(false)
  })

  it('has week and month views like Google; tapping a day number in the month opens that day', async () => {
    stubViewport(true)
    const { handler } = backend([
      event({ start: at(10, 9).toISOString(), end: at(10, 10).toISOString() }),
      event({ eventId: 'e9', title: '平安夜', allDay: true, start: at(24).toISOString(), end: at(25).toISOString() }),
    ])
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)

    await chooseView(/^周$/)
    await waitFor(() => expect(document.querySelectorAll('.cal-col')).toHaveLength(7))
    expect(column(7)).not.toBeNull()
    expect(column(13)).not.toBeNull()
    // 格子顶上已经有星期和日期，不要日期条
    expect(screen.queryByRole('group', { name: '这一周' })).not.toBeInTheDocument()
    expect(await screen.findByText('周会', IN_VIEW)).toBeInTheDocument()
    // 往左滑：下一周
    const grid = document.querySelector('.cal-m-grid') as HTMLElement
    fireEvent.touchStart(grid, { touches: [{ clientX: 300, clientY: 400 }] })
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 100, clientY: 410 }] })
    await waitFor(() => expect(column(14)).not.toBeNull())

    await chooseView(/^月$/)
    expect(await screen.findByText('平安夜')).toBeInTheDocument()
    // 星期只写一个字
    expect([...document.querySelectorAll('.cal-month-weekday')].map((el) => el.textContent)).toEqual(['一', '二', '三', '四', '五', '六', '日'])
    expect(screen.getByRole('button', { name: '2026年12月，选日期' })).toBeInTheDocument()
    // 往右滑：上个月
    const month = document.querySelector('.cal-m-grid') as HTMLElement
    fireEvent.touchStart(month, { touches: [{ clientX: 100, clientY: 400 }] })
    fireEvent.touchEnd(month, { changedTouches: [{ clientX: 300, clientY: 410 }] })
    expect(await screen.findByRole('button', { name: '2026年11月，选日期' })).toBeInTheDocument()
    fireEvent.touchStart(month, { touches: [{ clientX: 300, clientY: 400 }] })
    fireEvent.touchEnd(month, { changedTouches: [{ clientX: 100, clientY: 410 }] })
    expect(await screen.findByRole('button', { name: '2026年12月，选日期' })).toBeInTheDocument()
    // 点日期数字：去看那一天
    fireEvent.click(document.querySelector('.cal-month-cell .cal-day-num:not(:disabled)') as HTMLElement)
    await waitFor(() => expect(document.querySelectorAll('.cal-col')).toHaveLength(1))
  })

  // 日程上面一条一周日期（2026-12 改版）；点一天日程跳到那天
  it('the agenda has a week strip; tapping a day picks it', async () => {
    stubViewport(true)
    renderAt('/calendar?view=agenda', backend([event()]).handler)
    const strip = await screen.findByRole('group', { name: '这一周' })
    expect(screen.getByRole('button', { name: /^视图/ })).toHaveTextContent('日程')
    expect(within(strip).getAllByRole('button')).toHaveLength(7)
    const next = within(strip).getAllByRole('button', { pressed: false })[0]
    fireEvent.click(next)
    await waitFor(() => expect(next).toHaveAttribute('aria-pressed', 'true'))
  })

  it('opens on the month like Google; the month name opens a row of months to jump to', async () => {
    stubViewport(true)
    renderAt('/calendar', backend([event({ eventId: 'e9', title: '平安夜', allDay: true, start: at(24).toISOString(), end: at(25).toISOString() })]).handler)
    // 没写视图就是月视图，没有一周日期条
    expect(await screen.findByText('平安夜')).toBeInTheDocument()
    expect(document.querySelector('.cal-month')).not.toBeNull()
    expect(screen.queryByRole('group', { name: '这一周' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^视图/ })).toHaveTextContent('月')

    const month = screen.getByRole('button', { name: '2026年12月，选日期' })
    fireEvent.click(month)
    expect(month).toHaveAttribute('aria-expanded', 'true')
    const pills = screen.getByRole('group', { name: '月份' })
    expect(within(pills).getByRole('button', { name: '2026年12月' })).toHaveAttribute('aria-pressed', 'true')
    // 1 月前面写年份
    expect(within(pills).getByText('2027')).toBeInTheDocument()
    fireEvent.click(within(pills).getByRole('button', { name: '2027年2月' }))
    expect(await screen.findByRole('button', { name: '2027年2月，选日期' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name: '月份' })).not.toBeInTheDocument()
    expect(document.querySelector('.cal-month-cell .cal-day-num')).toHaveTextContent('1')

    // 「今天」回到这个月
    fireEvent.click(screen.getByRole('button', { name: '今天' }))
    expect(await screen.findByRole('button', { name: '2026年12月，选日期' })).toBeInTheDocument()
  })

  it('opens a small month from the month name in the other views to jump to any day', async () => {
    stubViewport(true)
    renderAt('/calendar?view=agenda', backend([]).handler)
    const month = await screen.findByRole('button', { name: '2026年12月，选日期' })
    fireEvent.click(month)
    expect(screen.queryByRole('group', { name: '月份' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '下个月' }))
    fireEvent.click(document.querySelector('.cal-mini-day[data-date="2027-01-20"]') as HTMLElement)
    expect(await screen.findByRole('button', { name: '2027年1月，选日期' })).toHaveAttribute('aria-expanded', 'false')
    expect(await screen.findByRole('region', { name: '1月20日 周三' })).toHaveTextContent('没有事件')
  })

  it('switches to a one-day or three-day grid; a tap on empty time opens 新建事件 there, and nothing can be dragged', async () => {
    stubViewport(true)
    const { handler, calls } = backend([event()])
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    await chooseView(/^日$/)
    await screen.findByText('周会', IN_VIEW)
    expect(document.querySelectorAll('.cal-col')).toHaveLength(1)
    expect(column(8)).not.toBeNull()

    // 方块不能拖：没有能拖的样子，按住拖动也不改时间
    const block = screen.getByText('周会', IN_VIEW).closest('.cal-ev') as HTMLElement
    expect(block).not.toHaveClass('is-draggable')
    fireEvent.pointerDown(block, { clientX: 10, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 10, clientY: 700 + HOUR_PX })
    fireEvent.pointerUp(window, { clientX: 10, clientY: 700 + HOUR_PX })
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)

    // 在空格子上手指动了（在滚动）：不新建
    const col = column(8)
    col.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 24 * HOUR_PX, width: 300, height: 24 * HOUR_PX, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.pointerDown(col, { clientX: 10, clientY: 16 * HOUR_PX + 5, button: 0 })
    fireEvent.pointerMove(window, { clientX: 10, clientY: 18 * HOUR_PX })
    fireEvent.pointerUp(window, { clientX: 10, clientY: 18 * HOUR_PX })
    expect(screen.queryByRole('dialog', { name: '新建事件' })).not.toBeInTheDocument()
    // 点一下：直接打开新建，时间是点的那半小时
    pressAt(col, 16 * HOUR_PX + 5)
    const dialog = await screen.findByRole('dialog', { name: '新建事件' })
    expect(within(dialog).getByLabelText('开始时间')).toHaveValue('16:00')
    expect(within(dialog).getByLabelText('结束时间')).toHaveValue('16:30')
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))

    await chooseView(/^3 天$/)
    await waitFor(() => expect(document.querySelectorAll('.cal-col')).toHaveLength(3))
    expect([8, 9, 10].every((d) => column(d) !== null)).toBe(true)
    // 在格子上往左滑：往后走三天
    const grid = document.querySelector('.cal-m-grid') as HTMLElement
    fireEvent.touchStart(grid, { touches: [{ clientX: 300, clientY: 400 }] })
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 150, clientY: 410 }] })
    await waitFor(() => expect(column(11)).not.toBeNull())
    expect(column(8)).toBeNull()
  })
})

describe('calendar sidebar', () => {
  it('has a mini month: today filled, the shown week tinted, a click jumps the date and keeps the view', async () => {
    const { router } = renderAt('/calendar', backend([event()]).handler)
    await screen.findByText('周会', IN_VIEW)
    const mini = document.querySelector('.cal-mini') as HTMLElement
    expect(within(mini).getByText('2026年12月')).toBeInTheDocument()
    expect(mini.querySelector('.cal-mini-day.is-today')).toHaveAttribute('data-date', '2026-12-08')
    // 周视图：12 月 7–13 日这一周涂了底色
    const tinted = [...mini.querySelectorAll('.cal-mini-day.is-in-range')].map((d) => d.getAttribute('data-date'))
    expect(tinted).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])

    fireEvent.click(mini.querySelector('.cal-mini-day[data-date="2026-12-23"]') as HTMLElement)
    await waitFor(() => expect(router.state.location.search).toBe('?date=2026-12-23'))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2026年12月')
    // 小月历自己能翻月，不影响主视图
    fireEvent.click(within(mini).getByRole('button', { name: '下个月' }))
    expect(within(mini).getByText('2027年1月')).toBeInTheDocument()
    expect(router.state.location.search).toBe('?date=2026-12-23')
  })

  it('keeps the day view when a day is picked in the mini month', async () => {
    const { router } = renderAt('/calendar?view=day&date=2026-12-08', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    fireEvent.click(document.querySelector('.cal-mini-day[data-date="2026-12-10"]') as HTMLElement)
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-10'))
    expect(router.state.location.search).toContain('view=day')
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(1)
  })

  it('hides weekends and declined events with the two checkboxes, remembered on the device', async () => {
    const declined = invitedByWang({ eventId: 'e4', title: '不去的会', myResponse: 'declined', start: at(11, 9).toISOString(), end: at(11, 10).toISOString() })
    renderAt('/calendar', backend([event(), declined]).handler)
    await screen.findByText('不去的会')
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(7)

    fireEvent.click(screen.getByRole('checkbox', { name: '显示周末' }))
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(5)
    expect(document.querySelector('.cal-day-head:last-child')).toHaveTextContent('周五')
    expect(localStorage.getItem('chat.calendar.showWeekends')).toBe('0')

    fireEvent.click(screen.getByRole('checkbox', { name: '显示已拒绝的事件' }))
    expect(screen.queryByText('不去的会')).not.toBeInTheDocument()
    expect(screen.getByText('周会', IN_VIEW)).toBeInTheDocument()
  })

  it('starts with the weekend hidden when the device remembers it', async () => {
    localStorage.setItem('chat.calendar.showWeekends', '0')
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(5)
    expect(screen.getByRole('checkbox', { name: '显示周末' })).not.toBeChecked()
  })

  it('puts the new event button in the header instead when the window is narrow', async () => {
    const original = window.matchMedia
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('1000px'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }))
    renderAt('/calendar', backend([]).handler)
    const button = await screen.findByRole('button', { name: '新建事件' })
    expect(button.closest('.cal-head')).not.toBeNull()
    expect(document.querySelector('.cal-side')).toBeNull()
    vi.stubGlobal('matchMedia', original)
  })
})

describe('calendar views', () => {
  const dayEvents = () => [
    event({ eventId: 'm1', title: '团建日', allDay: true, start: at(9).toISOString(), end: at(10).toISOString() }),
    event({ eventId: 'm2', title: 'A会', start: at(9, 10).toISOString(), end: at(9, 11).toISOString() }),
    event({ eventId: 'm3', title: 'B会', start: at(9, 11).toISOString(), end: at(9, 12).toISOString() }),
    event({ eventId: 'm4', title: 'C会', start: at(9, 12).toISOString(), end: at(9, 13).toISOString() }),
  ]

  it('shows the month as 6 weeks from the Monday before the 1st, with chips, times and a 还有 N 个 button', async () => {
    const { fetchMock } = renderAt('/calendar?view=month', backend(dayEvents()).handler)
    expect(await screen.findByText('团建日')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2026年12月')
    expect(document.querySelectorAll('.cal-month-cell')).toHaveLength(42)
    expect(document.querySelectorAll('.cal-month-weekday')).toHaveLength(7)
    expect(document.querySelector('.cal-month-cell')).toHaveClass('is-outside')
    expect(document.querySelector('.cal-month-cell.is-today .cal-day-num')).toHaveTextContent('8')
    expect(eventFetches(fetchMock)[0]).toContain(`from=${encodeURIComponent(new Date(2026, 10, 30).toISOString())}`)
    // 全天的是色块，有钟点的是「点 + 10:00 + 标题」
    const cell = document.querySelector(`.cal-month-cell[data-date="${at(9).getTime()}"]`) as HTMLElement
    expect(within(cell).getByRole('button', { name: '团建日' })).toHaveClass('cal-chip')
    expect(within(cell).getByRole('button', { name: /A会/ })).toHaveTextContent('10:00')
    // 一格最多 3 个，第 4 个收起来
    expect(within(cell).queryByText('C会')).not.toBeInTheDocument()
    fireEvent.click(within(cell).getByRole('button', { name: '还有 1 个' }))
    const all = await screen.findByRole('dialog', { name: '12月9日 周三 的事件' })
    fireEvent.click(within(all).getByRole('button', { name: /C会/ }))
    expect(await screen.findByRole('dialog', { name: 'C会' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: '12月9日 周三 的事件' })).not.toBeInTheDocument()
  })

  it('steps a month at a time, opens the day from its number, and quick-creates an all-day event from empty space', async () => {
    const { handler, calls } = backend([])
    const { router } = renderAt('/calendar?view=month&date=2026-12-08', handler)
    await screen.findByRole('button', { name: '新建事件' })
    fireEvent.click(screen.getByRole('button', { name: '下一段' }))
    await waitFor(() => expect(router.state.location.search).toContain('date=2027-01-08'))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2027年1月')
    fireEvent.click(screen.getByRole('button', { name: '上一段' }))
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-08'))

    fireEvent.click(document.querySelector(`.cal-month-cell[data-date="${at(9).getTime()}"]`) as HTMLElement)
    const quick = await screen.findByRole('dialog', { name: '快速新建' })
    expect(within(quick).getByText('12月9日 周三 · 全天')).toBeInTheDocument()
    fireEvent.change(within(quick).getByLabelText('标题'), { target: { value: '休假' } })
    fireEvent.click(within(quick).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeDefined())
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ title: '休假', allDay: true, start: at(9).toISOString(), end: at(10).toISOString() })

    fireEvent.click(screen.getByRole('button', { name: '查看 12月9日 周三' }))
    await waitFor(() => expect(router.state.location.search).toContain('view=day'))
    expect(router.state.location.search).toContain('date=2026-12-09')
  })

  it('hides weekends in the month view too', async () => {
    localStorage.setItem('chat.calendar.showWeekends', '0')
    renderAt('/calendar?view=month', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    expect(document.querySelectorAll('.cal-month-weekday')).toHaveLength(5)
    expect(document.querySelectorAll('.cal-month-cell')).toHaveLength(30)
  })

  it('lists 28 days from the date in the schedule view and steps 28 days', async () => {
    const { router, fetchMock } = renderAt('/calendar?view=agenda&date=2026-12-08', backend([event(), event({ eventId: 'j1', title: '新年会', start: new Date(2027, 0, 4, 9).toISOString(), end: new Date(2027, 0, 4, 10).toISOString() })]).handler)
    expect(await screen.findByText('周会', IN_VIEW)).toBeInTheDocument()
    expect(await screen.findByText('新年会')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '2026年12月 – 2027年1月' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '2027年1月' })).toBeInTheDocument()
    expect(eventFetches(fetchMock)[0]).toContain(`to=${encodeURIComponent(new Date(2027, 0, 5).toISOString())}`)
    fireEvent.click(screen.getByRole('button', { name: '下一段' }))
    await waitFor(() => expect(router.state.location.search).toContain('date=2027-01-05'))
  })

  it('switches views with the segmented control, whose tips name the keyboard keys', async () => {
    const { router } = renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    const group = screen.getByRole('radiogroup', { name: '视图' })
    const options = within(group).getAllByRole('radio')
    expect(options.map((o) => o.parentElement!.textContent)).toEqual(['日', '周', '月', '日程'])
    expect(options.map((o) => o.parentElement!.getAttribute('title'))).toEqual(['日 (D)', '周 (W)', '月 (M)', '日程 (A)'])
    fireEvent.click(options[2])
    await waitFor(() => expect(router.state.location.search).toContain('view=month'))
    await chooseView(/^周/)
    await waitFor(() => expect(router.state.location.search).not.toContain('view='))
  })
})

describe('calendar keyboard shortcuts', () => {
  it('T today, J / N next, K / P previous, D W M A views, C new event', async () => {
    const { router } = renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    const press = (key: string, target: Element = document.body) => fireEvent.keyDown(target, { key })

    press('j')
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-15'))
    press('n')
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-22'))
    press('k')
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-15'))
    press('p')
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-08'))
    press('j')
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-15'))
    press('t')
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-08'))

    press('m')
    await waitFor(() => expect(router.state.location.search).toContain('view=month'))
    press('a')
    await waitFor(() => expect(router.state.location.search).toContain('view=agenda'))
    press('d')
    await waitFor(() => expect(router.state.location.search).toContain('view=day'))
    press('w')
    await waitFor(() => expect(router.state.location.search).not.toContain('view='))

    press('c')
    expect(await screen.findByRole('dialog', { name: '新建事件' })).toBeInTheDocument()
  })

  it('ignores keys while typing, with a modifier, or while a dialog is open', async () => {
    const { router } = renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    pressAt(column(9), HOUR_PX * 14)
    const field = within(await screen.findByRole('dialog', { name: '快速新建' })).getByLabelText('标题')
    fireEvent.keyDown(field, { key: 'm' })
    expect(router.state.location.search).toBe('')

    fireEvent.keyDown(document.body, { key: 'm', ctrlKey: true })
    expect(router.state.location.search).toBe('')

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: '新建事件' }))
    await screen.findByRole('dialog', { name: '新建事件' })
    fireEvent.keyDown(document.body, { key: 'm' })
    expect(router.state.location.search).toBe('')
  })

  it('shows the key in the button titles', async () => {
    renderAt('/calendar', backend([]).handler)
    expect(await screen.findByRole('button', { name: '今天' })).toHaveAttribute('title', '今天 (T)')
    expect(screen.getByRole('button', { name: '下一段' })).toHaveAttribute('title', '下一段 (J)')
  })
})

describe('calendar details popover', () => {
  it('sits beside the clicked event with icon buttons on top, and is centered for a deep link', async () => {
    const meeting = event({
      attendees: [
        { userId: 'u2', displayName: '王芳', response: 'accepted' },
        { userId: 'u3', displayName: '李娜', response: 'declined' },
      ],
    })
    renderAt('/calendar', backend([meeting]).handler)
    fireEvent.click(await screen.findByText('周会', IN_VIEW))
    const dialog = await screen.findByRole('dialog', { name: '周会' })
    expect(dialog).toHaveClass('cal-popover')
    expect(dialog.style.left).not.toBe('')
    expect(within(dialog).getByRole('button', { name: '编辑' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '取消事件' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '关闭' })).toBeInTheDocument()
    // 组织者算参加：3 人，2 参加（含组织者），1 不参加
    expect(within(dialog).getByText('3 人 · 2 参加 · 1 不参加 · 0 待定')).toBeInTheDocument()
    expect(within(dialog).getByText('Ana').closest('li')).toHaveTextContent('组织者')
  })

  it('does not anchor a deep-linked event', async () => {
    renderAt('/calendar?event=e1', backend([event()]).handler)
    expect(await screen.findByRole('dialog', { name: '周会' })).not.toHaveClass('cal-popover')
  })

  it('has 参加 / 不参加 at the bottom for an invitee, and no edit buttons', async () => {
    renderAt('/calendar', backend([invitedByWang()]).handler)
    fireEvent.click(await screen.findByText('评审'))
    const dialog = await screen.findByRole('dialog', { name: '评审' })
    expect(within(dialog).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
    expect(within(dialog).getByText('2 人 · 1 参加 · 0 不参加 · 1 待定')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '不参加' })).toBeInTheDocument()
  })
})

describe('calendar grid details', () => {
  it('fades events that already ended, shows the time range, and opens a day from its number', async () => {
    const { router } = renderAt(
      '/calendar',
      backend([
        event({ eventId: 'p1', title: '早会', start: at(8, 8).toISOString(), end: at(8, 9).toISOString() }),
        event({ eventId: 'p2', title: '长会', start: at(8, 14).toISOString(), end: at(8, 16).toISOString() }),
        event({ eventId: 'p3', title: '短会', start: at(9, 14).toISOString(), end: at(9, 14, 30).toISOString() }),
      ]).handler,
    )
    expect((await screen.findByText('早会', IN_VIEW)).closest('.cal-ev')).toHaveClass('is-past')
    expect(screen.getByText('长会', IN_VIEW).closest('.cal-ev')).not.toHaveClass('is-past')
    expect(screen.getByText('长会', IN_VIEW).closest('.cal-ev')).toHaveTextContent('14:00 – 16:00')
    // 矮的方块一行：标题加开始时间
    expect(screen.getByText('短会').closest('.cal-ev')).toHaveClass('is-short')
    expect(screen.getByText('短会').closest('.cal-ev')).toHaveTextContent('14:00')
    expect(screen.getByText('短会').closest('.cal-ev')).not.toHaveTextContent('14:30')

    fireEvent.click(screen.getByRole('button', { name: '查看 12月10日 周四' }))
    await waitFor(() => expect(router.state.location.search).toContain('view=day'))
    expect(router.state.location.search).toContain('date=2026-12-10')
  })

  it('shows two all-day events per day and a 还有 N 个 toggle that expands the row', async () => {
    const chips = ['甲', '乙', '丙', '丁'].map((title, i) =>
      event({ eventId: `a${i}`, title: `全天${title}`, allDay: true, start: at(9).toISOString(), end: at(10).toISOString() }),
    )
    renderAt('/calendar', backend(chips).handler)
    expect(await screen.findByText('全天甲')).toBeInTheDocument()
    expect(screen.queryByText('全天丙')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '还有 2 个' }))
    expect(screen.getByText('全天丙')).toBeInTheDocument()
    expect(screen.getByText('全天丁')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(screen.queryByText('全天丙')).not.toBeInTheDocument()
  })
})

describe('calendar drag to change times', () => {
  /** jsdom 量不出位置：给每一列一个 100 宽的框，列 i 在 x = i * 100 */
  function layoutColumns() {
    document.querySelectorAll<HTMLElement>('.cal-col').forEach((col, i) => {
      col.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 100, top: 0, bottom: 24 * HOUR_PX, width: 100, height: 24 * HOUR_PX, x: i * 100, y: 0, toJSON: () => ({}) })
    })
  }
  const blockOf = (title: string) => screen.getByText(title, IN_VIEW).closest('.cal-ev') as HTMLElement

  it('moves an own one-off event to another day and time, then undoes it', async () => {
    const { handler, calls } = backend([event({ notes: '带数据', attendees: [{ userId: 'u2', displayName: '王芳', response: 'accepted' }] })])
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    layoutColumns()
    const block = blockOf('周会')
    expect(block).toHaveClass('is-draggable')
    // 周二（第 2 列）拖到周三（第 3 列），再往下一小时（多出 3px 对齐到 15 分钟）
    fireEvent.pointerDown(block, { clientX: 150, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 250, clientY: 700 + HOUR_PX + 3 })
    expect(blockOf('周会').closest('.cal-col')).toBe(column(9))
    fireEvent.pointerUp(window, { clientX: 250, clientY: 700 + HOUR_PX + 3 })

    // 界面马上动了
    await waitFor(() => expect(blockOf('周会').closest('.cal-col')).toBe(column(9)))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeDefined())
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url).toBe('/api/calendar/events/e1')
    expect(put.body).toEqual({
      title: '周会',
      notes: '带数据',
      start: at(9, 15).toISOString(),
      end: at(9, 16).toISOString(),
      allDay: false,
      timeZone: 'Asia/Shanghai',
      recurrence: 'none',
      reminderMinutes: 15,
      online: false,
      conversationId: null,
      attendeeIds: ['u2'],
    })
    const toast = await screen.findByRole('status')
    expect(toast).toHaveTextContent('已改到 12月9日 周三 15:00')

    fireEvent.click(within(toast).getByRole('button', { name: '撤销' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2))
    expect(calls.filter((c) => c.method === 'PUT')[1].body).toMatchObject({ start: at(8, 14).toISOString(), end: at(8, 15).toISOString() })
    await waitFor(() => expect(blockOf('周会').closest('.cal-col')).toBe(column(8)))
    expect(screen.queryByText('已改到', { exact: false })).not.toBeInTheDocument()
  })

  it('keeps auto-decline and mute when a focus time is dragged, also on undo', async () => {
    const { handler, calls } = backend([event({ title: '专注', kind: 'focus', autoDecline: true, declineMessage: '在忙', muteNotifications: true })])
    renderAt('/calendar', handler)
    await screen.findByText('专注', IN_VIEW)
    layoutColumns()
    fireEvent.pointerDown(blockOf('专注'), { clientX: 150, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 250, clientY: 700 })
    fireEvent.pointerUp(window, { clientX: 250, clientY: 700 })
    fireEvent.click(within(await screen.findByRole('status')).getByRole('button', { name: '撤销' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2))
    for (const put of calls.filter((c) => c.method === 'PUT')) {
      expect(put.body).toMatchObject({ autoDecline: true, declineMessage: '在忙', muteNotifications: true })
    }
  })

  it('does not invite the other members of the chat when a meeting is dragged', async () => {
    const { handler, calls } = backend([event({ attendees: [{ userId: 'u2', displayName: '王芳', response: 'pending', invited: false }] })])
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    layoutColumns()
    fireEvent.pointerDown(blockOf('周会'), { clientX: 150, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 250, clientY: 700 })
    fireEvent.pointerUp(window, { clientX: 250, clientY: 700 })
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ attendeeIds: [] }))
  })

  it('drags the bottom edge to change only the end, at least 15 minutes', async () => {
    const { handler, calls } = backend([event()])
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    layoutColumns()
    const handle = blockOf('周会').querySelector('.cal-ev-resize') as HTMLElement
    fireEvent.pointerDown(handle, { clientX: 150, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 150, clientY: 700 + HOUR_PX / 2 })
    fireEvent.pointerUp(window, { clientX: 150, clientY: 700 + HOUR_PX / 2 })
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeDefined())
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ start: at(8, 14).toISOString(), end: at(8, 15, 30).toISOString() })

    // 往上拉过头：结束不会早于开始 + 15 分钟
    layoutColumns()
    const again = blockOf('周会').querySelector('.cal-ev-resize') as HTMLElement
    fireEvent.pointerDown(again, { clientX: 150, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 150, clientY: 700 - HOUR_PX * 5 })
    fireEvent.pointerUp(window, { clientX: 150, clientY: 700 - HOUR_PX * 5 })
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2))
    expect(calls.filter((c) => c.method === 'PUT')[1].body).toMatchObject({ end: at(8, 14, 15).toISOString() })
  })

  it('still opens the details on a plain click, without any change', async () => {
    const { handler, calls } = backend([event()])
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    layoutColumns()
    const block = blockOf('周会')
    fireEvent.pointerDown(block, { clientX: 150, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 151, clientY: 702 })
    fireEvent.pointerUp(window, { clientX: 151, clientY: 702 })
    fireEvent.click(within(block).getByRole('button', { name: /周会/ }))
    expect(await screen.findByRole('dialog', { name: '周会' })).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('puts the failed move back and says why', async () => {
    const { handler } = backend([event()], { error: { status: 400, body: { code: 'validation_failed', message: 'x', fields: {} } } })
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    layoutColumns()
    fireEvent.pointerDown(blockOf('周会'), { clientX: 150, clientY: 700, button: 0 })
    fireEvent.pointerMove(window, { clientX: 250, clientY: 700 })
    fireEvent.pointerUp(window, { clientX: 250, clientY: 700 })
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    await waitFor(() => expect(blockOf('周会').closest('.cal-col')).toBe(column(8)))
  })

  it('cannot drag a repeating event or somebody else’s event', async () => {
    const { handler, calls } = backend([event({ recurrence: 'weekly' }), invitedByWang()])
    renderAt('/calendar', handler)
    await screen.findByText('周会', IN_VIEW)
    layoutColumns()
    for (const title of ['周会', '评审']) {
      const block = blockOf(title)
      expect(block).not.toHaveClass('is-draggable')
      expect(block.querySelector('.cal-ev-resize')).toBeNull()
      fireEvent.pointerDown(block, { clientX: 150, clientY: 700, button: 0 })
      fireEvent.pointerMove(window, { clientX: 350, clientY: 900 })
      fireEvent.pointerUp(window, { clientX: 350, clientY: 900 })
    }
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
    expect(blockOf('周会').closest('.cal-col')).toBe(column(8))
  })
})

describe('calendar agenda list look', () => {
  it('has a month heading when the month changes, a date column per day, and faded past events', async () => {
    stubViewport(true)
    const { handler } = backend([
      event({ eventId: 'p1', title: '早会', start: at(8, 8).toISOString(), end: at(8, 9).toISOString() }),
      event({ eventId: 'p2', title: '下午会', start: at(8, 14).toISOString(), end: at(8, 15).toISOString() }),
      event({ eventId: 'j1', title: '新年会', start: new Date(2027, 0, 4, 9).toISOString(), end: new Date(2027, 0, 4, 10).toISOString() }),
    ])
    renderAt('/calendar?view=agenda', handler)
    expect(await screen.findByText('新年会')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['2026年12月', '2027年1月'])

    const today = screen.getByRole('region', { name: '今天' })
    expect(today.querySelector('.cal-agenda-date')).toHaveClass('is-today')
    expect(today.querySelector('.cal-agenda-weekday')).toHaveTextContent('周二')
    expect(today.querySelector('.cal-agenda-num')).toHaveTextContent('8')
    // 事件是卡片，写时间范围；已经结束的淡一些
    expect(screen.getByText('早会', IN_VIEW).closest('li')).toHaveClass('is-past')
    expect(screen.getByText('下午会').closest('li')).not.toHaveClass('is-past')
    expect(within(screen.getByText('下午会').closest('li') as HTMLElement).getByText('14:00 – 15:00')).toBeInTheDocument()
    const january = screen.getByRole('region', { name: '1月4日 周一' })
    expect(january.querySelector('.cal-agenda-num')).toHaveTextContent('4')
    expect(january.querySelector('.cal-agenda-date')).not.toHaveClass('is-today')
  })
})

describe('calendar: the other kinds in the + menu', () => {
  async function openKind(name: string) {
    fireEvent.click(await screen.findByRole('button', { name: '新建的种类' }))
    fireEvent.click(await screen.findByRole('option', { name }))
  }
  const posted = (calls: Calls[]) => calls.find((c) => c.method === 'POST' && c.url === '/api/calendar/events')?.body
  const save = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

  it('lists the kinds next to 新建 on a computer, in the same order as the phone', async () => {
    const { handler } = backend([])
    renderAt('/calendar', handler)
    fireEvent.click(await screen.findByRole('button', { name: '新建的种类' }))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['生日', '工作地点', '专注时间', '外出', '任务', '事件'])
  })

  it('creates a private all-day task: no people, chat or online meeting', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    await openKind('任务')
    const dialog = await screen.findByRole('dialog', { name: '新建任务' })
    expect(within(dialog).queryByLabelText('邀请同事')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('switch', { name: /线上会议/ })).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '交周报' } })
    fireEvent.change(within(dialog).getByLabelText('日期'), { target: { value: '2026-12-09' } })
    save(dialog)
    await waitFor(() => expect(posted(calls)).toBeDefined())
    expect(posted(calls)).toMatchObject({
      kind: 'task',
      title: '交周报',
      allDay: true,
      start: at(9).toISOString(),
      end: at(10).toISOString(),
      reminderMinutes: null,
      online: false,
      attendeeIds: [],
    })
  })

  it('a task at a time only asks for when, and lasts 30 minutes', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    await openKind('任务')
    const dialog = await screen.findByRole('dialog', { name: '新建任务' })
    fireEvent.click(within(dialog).getByRole('switch', { name: '全天' }))
    expect(within(dialog).queryByLabelText('结束')).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '打电话' } })
    fireEvent.change(within(dialog).getByLabelText('日期'), { target: { value: '2026-12-09' } })
    fireEvent.change(within(dialog).getByLabelText('开始'), { target: { value: '17:00' } })
    save(dialog)
    await waitFor(() => expect(posted(calls)).toBeDefined())
    expect(posted(calls)).toMatchObject({ allDay: false, start: at(9, 17).toISOString(), end: at(9, 17, 30).toISOString() })
  })

  it('out of office declines meetings with a message, on by default', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    await openKind('外出')
    const dialog = await screen.findByRole('dialog', { name: '外出' })
    expect(within(dialog).getByLabelText('标题')).toHaveValue('外出')
    expect(within(dialog).getByRole('switch', { name: /自动拒绝会议/ })).toBeChecked()
    expect(within(dialog).queryByLabelText('提醒')).not.toBeInTheDocument()
    // 默认就是今天一天（结束日期不会早于开始）
    expect(within(dialog).getByLabelText('开始日期')).toHaveValue('2026-12-08')
    expect(within(dialog).getByLabelText('结束日期')).toHaveValue('2026-12-08')
    fireEvent.change(within(dialog).getByLabelText('开始日期'), { target: { value: '2026-12-21' } })
    fireEvent.change(within(dialog).getByLabelText('结束日期'), { target: { value: '2026-12-30' } })
    fireEvent.change(within(dialog).getByLabelText('拒绝时附上的话'), { target: { value: '休假中，31日回来' } })
    save(dialog)
    await waitFor(() => expect(posted(calls)).toBeDefined())
    expect(posted(calls)).toMatchObject({
      kind: 'out_of_office',
      title: '外出',
      allDay: true,
      start: at(21).toISOString(),
      end: at(31).toISOString(),
      autoDecline: true,
      declineMessage: '休假中，31日回来',
      reminderMinutes: null,
    })
  })

  it('focus time is always at a time and can mute notifications', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    await openKind('专注时间')
    const dialog = await screen.findByRole('dialog', { name: '专注时间' })
    expect(within(dialog).queryByRole('switch', { name: '全天' })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('switch', { name: /自动拒绝会议/ }))
    expect(within(dialog).queryByLabelText('拒绝时附上的话')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('switch', { name: '这段时间不推送通知' })).toBeChecked()
    save(dialog)
    await waitFor(() => expect(posted(calls)).toBeDefined())
    expect(posted(calls)).toMatchObject({ kind: 'focus', title: '专注时间', allDay: false, autoDecline: false, declineMessage: '', muteNotifications: true })
  })

  it('a working location picks a place instead of a title', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    await openKind('工作地点')
    const dialog = await screen.findByRole('dialog', { name: '工作地点' })
    expect(within(dialog).queryByLabelText('标题')).not.toBeInTheDocument()
    // 其他地点要写名字
    fireEvent.click(within(dialog).getByLabelText('其他地点'))
    save(dialog)
    expect(await within(dialog).findByLabelText('地点名称')).toHaveAttribute('aria-invalid', 'true')
    expect(posted(calls)).toBeUndefined()

    fireEvent.click(within(dialog).getByLabelText('在家'))
    fireEvent.change(within(dialog).getByLabelText('日期'), { target: { value: '2026-12-09' } })
    fireEvent.change(within(dialog).getByLabelText('重复'), { target: { value: 'weekdays' } })
    save(dialog)
    await waitFor(() => expect(posted(calls)).toBeDefined())
    expect(posted(calls)).toMatchObject({
      kind: 'working_location',
      title: '',
      locationKind: 'home',
      locationName: '',
      allDay: true,
      recurrence: 'weekdays',
      start: at(9).toISOString(),
      end: at(10).toISOString(),
    })
  })

  it('a birthday is one day that comes back every year', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    await openKind('生日')
    const dialog = await screen.findByRole('dialog', { name: '添加生日' })
    expect(within(dialog).getByLabelText('标题')).toHaveAttribute('placeholder', '例如：王芳的生日')
    expect(within(dialog).getByLabelText('重复')).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '王芳的生日' } })
    fireEvent.change(within(dialog).getByLabelText('日期'), { target: { value: '2026-12-20' } })
    save(dialog)
    await waitFor(() => expect(posted(calls)).toBeDefined())
    expect(posted(calls)).toMatchObject({ kind: 'birthday', recurrence: 'yearly', allDay: true, start: at(20).toISOString(), end: at(21).toISOString() })
  })

  it('ticks off a task right in the list; shows the working location and out of office', async () => {
    stubViewport(true)
    const task = event({ eventId: 't1', kind: 'task', title: '交周报', start: at(8, 17).toISOString(), end: at(8, 17, 30).toISOString() })
    const place = event({ eventId: 'w1', kind: 'working_location', title: 'home', locationKind: 'home', allDay: true, start: at(8).toISOString(), end: at(9).toISOString() })
    const away = event({ eventId: 'o1', kind: 'out_of_office', title: '休假', allDay: true, start: at(9).toISOString(), end: at(12).toISOString() })
    const { handler, calls } = backend([task, place, away])
    renderAt('/calendar?view=agenda', handler)
    expect(await screen.findByText('在家办公')).toBeInTheDocument()
    expect(screen.getByText('休假').closest('li')).toHaveClass('cal-kind-out_of_office')

    fireEvent.click(screen.getByRole('button', { name: '标为已完成 · 交周报' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/done'))?.body).toEqual({ occurrenceStart: task.start, done: true }))
    await waitFor(() => expect(screen.getByText('交周报').closest('li')).toHaveClass('is-done'))
    expect(screen.getByRole('button', { name: '标为未完成 · 交周报' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows why a colleague declined automatically', async () => {
    const meeting = event({ attendees: [{ userId: 'u3', displayName: '李娜', response: 'declined', comment: '休假中，30日回来' }] })
    const { handler } = backend([meeting])
    renderAt('/calendar?event=e1', handler)
    expect(await screen.findByText('自动回复：休假中，30日回来')).toBeInTheDocument()
  })
})
