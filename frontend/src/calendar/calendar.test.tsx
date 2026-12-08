import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '../api/calendar'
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

function backend(initial: CalendarEvent[], opts: { chats?: Conversation[]; error?: { status: number; body: unknown }; series?: Record<string, CalendarEvent> } = {}) {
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
    const one = /^\/api\/calendar\/events\/([^/]+)(\/response)?$/.exec(u.pathname)
    if (one) {
      const found = (method === 'GET' && opts.series?.[one[1]]) || events.find((e) => e.eventId === one[1])
      if (!found) return { status: 404, body: { code: 'event_not_found' } }
      if (one[2] && method === 'PUT') {
        events = events.map((e) => (e.eventId === found.eventId ? { ...e, myResponse: body!.response as CalendarEvent['myResponse'] } : e))
        return { status: 204 }
      }
      if (method === 'PUT') return opts.error ?? { status: 200, body: { ...found, ...(body as object) } }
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

    expect(await screen.findByText('周会')).toBeInTheDocument()
    const rail = screen.getByRole('navigation', { name: '聊天和团队' })
    expect(within(rail).getByRole('link', { name: '日历' })).toHaveAttribute('aria-current', 'page')
    // 周一到周日七列，今天（8 号）高亮
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(7)
    expect(document.querySelector('.cal-day-head.is-today .cal-day-num')).toHaveTextContent('8')
    expect(document.querySelector('.cal-day-head')).toHaveTextContent('周一')
    // 样式：灰（自己的提醒）、虚线（没回复的邀请）、淡并划掉（不参加）、实心（有人的事件，包括自己组织的）
    expect(screen.getByText('周会').closest('.cal-ev')).toHaveClass('cal-tone-personal')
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
    await screen.findByText('周会')

    fireEvent.click(screen.getByRole('button', { name: '下一段' }))
    await waitFor(() => expect(router.state.location.search).toBe('?date=2026-12-15'))
    await waitFor(() => expect(eventFetches(fetchMock).at(-1)).toContain(encodeURIComponent(at(14).toISOString())))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2026年12月14日 – 20日')

    fireEvent.click(screen.getByRole('button', { name: '日' }))
    await waitFor(() => expect(router.state.location.search).toContain('view=day'))
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '今天' }))
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-08'))
    expect(await screen.findByText('周会')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '日' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens the day view straight from the address', async () => {
    renderAt('/calendar?view=day&date=2026-12-09', backend([invitedByWang()]).handler)
    expect(await screen.findByText('评审')).toBeInTheDocument()
    expect(document.querySelectorAll('.cal-day-head')).toHaveLength(1)
    expect(document.querySelector('.cal-day-head')).toHaveTextContent('周三')
  })

  it('opens the new event form from an empty slot, rounded to 30 minutes', async () => {
    renderAt('/calendar', backend([]).handler)
    await screen.findByRole('button', { name: '新建事件' })
    const wednesday = document.querySelector(`.cal-col[data-date="${at(9).getTime()}"]`) as HTMLElement
    fireEvent.click(wednesday, { clientY: HOUR_PX * 14 + 30 })

    const dialog = await screen.findByRole('dialog', { name: '新建事件' })
    expect(within(dialog).getByLabelText('日期')).toHaveValue('2026-12-09')
    expect(within(dialog).getByLabelText('开始')).toHaveValue('14:30')
    expect(within(dialog).getByLabelText('结束')).toHaveValue('15:00')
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
    fireEvent.click(await screen.findByText('周会'))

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
    fireEvent.click(await screen.findByText('周会'))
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
    fireEvent.click(await screen.findByText('周会'))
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
    fireEvent.click(await screen.findByText('周会'))
    expect(await within(await screen.findByRole('dialog', { name: '周会' })).findByRole('link', { name: '李娜' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    fireEvent.click(await screen.findByText('评审'))
    expect(await within(await screen.findByRole('dialog', { name: '评审' })).findByRole('link', { name: '王芳' })).toBeInTheDocument()
  })

  it('says 频道 over a channel link', async () => {
    const channelEvent = event({ conversation: { id: 'c9', kind: 'channel', title: 'general', teamId: 't1' } })
    renderAt('/calendar', backend([channelEvent]).handler)
    fireEvent.click(await screen.findByText('周会'))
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
    fireEvent.click(await screen.findByText('周会'))
    fireEvent.click(within(await screen.findByRole('dialog', { name: '周会' })).getByRole('button', { name: '编辑' }))

    const form = await screen.findByRole('dialog', { name: '编辑事件' })
    expect(within(form).getByLabelText('标题')).toHaveValue('周会')
    expect(within(form).getByLabelText('日期')).toHaveValue('2026-12-01')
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

  it('asks before cancelling, then deletes', async () => {
    const { handler, calls } = backend([event()])
    renderAt('/calendar', handler)
    fireEvent.click(await screen.findByText('周会'))
    const details = await screen.findByRole('dialog', { name: '周会' })
    fireEvent.click(within(details).getByRole('button', { name: '取消事件' }))

    const confirm = await screen.findByRole('dialog', { name: '取消这个事件？' })
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(within(confirm).getByRole('button', { name: '取消事件' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/calendar/events/e1'))
    await waitFor(() => expect(screen.queryByText('周会')).not.toBeInTheDocument())
  })

  it('says the whole series goes when cancelling a repeating event', async () => {
    renderAt('/calendar', backend([event({ recurrence: 'daily' })]).handler)
    fireEvent.click((await screen.findAllByText('周会'))[0])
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
    fireEvent.change(within(dialog).getByLabelText('日期'), { target: { value: '2026-12-09' } })
    fireEvent.change(within(dialog).getByLabelText('开始'), { target: { value: '09:00' } })
    fireEvent.change(within(dialog).getByLabelText('重复'), { target: { value: 'weekdays' } })
    fireEvent.change(within(dialog).getByLabelText('提醒'), { target: { value: '5' } })
    fireEvent.change(within(dialog).getByLabelText('备注'), { target: { value: '  讲进度  ' } })
    await invite(dialog, '李娜')
    fireEvent.click(within(dialog).getByRole('button', { name: '发送邀请' }))

    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url === '/api/calendar/events')).toBeDefined())
    const body = calls.find((c) => c.url === '/api/calendar/events' && c.method === 'POST')!.body!
    expect(body).toEqual({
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

  it('uses the chosen chat for an online meeting without opening another one', async () => {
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
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ online: true, conversationId: 'd1', attendeeIds: [] })
  })

  it('shows field errors without calling the server', async () => {
    const { handler, calls } = backend([])
    renderAt('/calendar', handler)
    const dialog = await openNew()
    // 没写标题
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText('这里不能为空')).toBeInTheDocument()
    // 结束早于开始
    fireEvent.change(within(dialog).getByLabelText('标题'), { target: { value: '会' } })
    fireEvent.change(within(dialog).getByLabelText('开始'), { target: { value: '15:00' } })
    fireEvent.change(within(dialog).getByLabelText('结束'), { target: { value: '14:00' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(await within(dialog).findByText('结束要晚于开始')).toBeInTheDocument()
    // 线上会议没有人也没有会话
    fireEvent.change(within(dialog).getByLabelText('结束'), { target: { value: '16:00' } })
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
    fireEvent.click(await screen.findByText('线上周会'))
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
    await screen.findByText('线上周会')
    expect(screen.getAllByRole('button', { name: '加入' }).length).toBeGreaterThan(0)
  })

  it('has no join button after the end time', async () => {
    setNow(at(8, 12, 1))
    renderAt('/calendar', backend([meeting()]).handler)
    fireEvent.click(await screen.findByText('线上周会'))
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
    fireEvent.click(await screen.findByText('周会'))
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
    await screen.findByText('周会')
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
    renderAt('/calendar', handler)

    expect(await screen.findByRole('heading', { name: '今天' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '明天' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '12月14日 周一' })).toBeInTheDocument()
    expect(screen.getByText('周会')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '主导航' })
    expect(within(nav).getByRole('link', { name: '日历' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 1, name: '日历' })).toBeInTheDocument()
  })

  it('answers an invitation right in the list and creates events from the + button', async () => {
    stubViewport(true)
    const { handler, calls } = backend([invitedByWang()])
    renderAt('/calendar', handler)
    const item = (await screen.findByText('评审')).closest('li') as HTMLElement
    fireEvent.click(within(item).getByRole('button', { name: '参加' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ response: 'accepted' }))

    fireEvent.click(screen.getByRole('button', { name: '新建事件' }))
    expect(await screen.findByRole('dialog', { name: '新建事件' })).toBeInTheDocument()
  })

  it('shows the other person’s name under a direct chat event in the list', async () => {
    stubViewport(true)
    const meeting = event({ start: at(8, 14).toISOString(), conversation: { id: 'd1', kind: 'dm', title: null, teamId: null } })
    renderAt('/calendar', backend([meeting], { chats: [dm] }).handler)
    const item = (await screen.findByText('周会')).closest('li') as HTMLElement
    expect(await within(item).findByText('王芳')).toHaveClass('cal-agenda-meta')
  })

  it('loads the next four weeks when asked', async () => {
    stubViewport(true)
    const { handler } = backend([])
    const { fetchMock } = renderAt('/calendar', handler)
    expect(await screen.findByText('接下来几周没有事件。')).toBeInTheDocument()
    expect(eventFetches(fetchMock)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '看更晚的' }))
    await waitFor(() => expect(eventFetches(fetchMock)).toHaveLength(2))
    // 第二段从第一段结束的地方接着拉
    expect(eventFetches(fetchMock)[1]).toContain(`from=${encodeURIComponent(new Date(2027, 0, 5).toISOString())}`)
  })
})
