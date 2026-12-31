import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { WorkBoard, WorkItem } from '../api/work'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { useWorkCardDraft } from './workCard'

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

const work = (over: Partial<WorkItem>) => ({
  id: 'w1', entityId: 'e1', job: null, state: 'doing', own: false, title: '修摄像头', content: '先看电源', priority: 'urgent', due: '2026-12-30', firstDue: null, plan: null,
  steps: [], result: null, finished: null, returnReason: null, returns: 0, wasLate: false, lateCode: null, lateNote: null, lateKnown: false, ask: null, cycle: null,
  handed: null, keep: false, assignee: 'a-me', department: null, by: 'a-head', at: '2026-12-29T01:00:00Z', files: [], proof: [], ...over,
}) as WorkItem

const board = (over: Partial<WorkBoard> = {}, items = [work({})]) => ({
  mine: { today: '2026-12-31', me: 'a-me', entityId: 'e1', people: [], items, priorities: [] },
  queue: [], toShare: [], late: [], leaving: [], people: [{ id: 'a-me', name: 'Ana' }, { id: 'a-head', name: 'Daniel Tan' }, { id: 'a-kai', name: 'Kai Xin' }],
  priorities: [], departments: {}, chat: { 'a-head': 'u2', 'a-kai': 'u3' }, fresh: [], ...over,
}) as unknown as WorkBoard

const me = {
  id: 'u1', email: 'ana@kunzz.example', displayName: 'Ana', companyName: 'Kunzz', role: 'employee', locale: 'zh-CN', theme: 'system', policyAccepted: true, avatarUrl: null,
}

const team = {
  today: '2026-12-31', me: 'a-me', entityId: 'e1', entities: [{ id: 'e1', name: 'Kunzz' }], priorities: [], chat: { 'a-kai': 'u3' },
  departments: [{ id: 'd1', name: 'IT', mine: true, heads: ['a-me'] }, { id: 'd2', name: 'Marketing', mine: false, heads: ['a-mei'] }],
  people: [
    { id: 'a-kai', name: 'Chong Kai Xin', departmentId: 'd1', assignable: true, open: 2, late: 1, departure: null },
    { id: 'a-arj', name: 'Arjun Nair', departmentId: 'd1', assignable: true, open: 0, late: 0, departure: null },
    { id: 'a-mei', name: 'Mei Ling', departmentId: 'd2', assignable: false, open: 0, late: 0, departure: null },
  ],
}

function open(path: string, answer: WorkBoard, summary = { enabled: true, unread: 2 }) {
  const asked: { method: string; url: string; body: unknown }[] = []
  renderAt(path, (url, init) => {
    const method = init?.method ?? 'GET'
    asked.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/work/summary') return { status: 200, body: summary }
    if (/\/(seen|opened)$/.test(url)) return { status: 204 }
    if (url.endsWith('/log')) return { status: 200, body: [] }
    if (url.startsWith('/api/work/team')) return { status: 200, body: team }
    if (/^\/api\/work(\?|$)/.test(url)) return { status: 200, body: answer }
    if (url.startsWith('/api/work/')) return { status: 200, body: { undo: null, count: 1, skipped: 0 } }
    if (url === '/api/chats' && method === 'POST') return { status: 200, body: { id: 'd1', type: 'dm', teamId: null, memberIds: ['u1', 'u2'] } }
    if (url === '/api/teams' || url === '/api/chats' || url.startsWith('/api/users')) return { status: 200, body: [] }
    return { status: 404, body: { code: 'unknown' } }
  })
  return { asked }
}

describe('「工作」页', () => {
  it('竖栏有「工作」和红色数字，打开后告诉服务器看过了', async () => {
    const { asked } = open('/work', board())
    expect(await screen.findByText('修摄像头')).toBeTruthy()
    expect(screen.getByText('超了 1 天')).toBeTruthy()
    await waitFor(() => expect(asked.some((a) => a.method === 'POST' && a.url.includes('/api/work/seen'))).toBe(true))
  })

  it('没有 AIOS 账号的人，竖栏没有这一格', async () => {
    open('/calendar', board(), { enabled: false, unread: 0 })
    expect(await screen.findByRole('link', { name: /日历/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /^工作/ })).toBeNull()
  })

  it('手机底部「工作」在「聊天」旁边', async () => {
    stubViewport(true)
    open('/work', board())
    const names = await waitFor(() => {
      const links = [...document.querySelectorAll('nav a')].map((a) => a.getAttribute('href'))
      expect(links).toContain('/work')
      return links
    })
    expect(names.indexOf('/work')).toBe(names.indexOf('/chat') + 1)
  })

  it('超时了才交：要写做了什么，还要选原因', async () => {
    const { asked } = open('/work', board())
    fireEvent.click(await screen.findByRole('button', { name: '交结果' }))
    const dialog = document.querySelector<HTMLElement>('dialog.wk-dialog')!
    const send = () => fireEvent.click(within(dialog).getByRole('button', { name: '交结果', hidden: true }))
    const sent = () => asked.find((a) => a.url.includes('/submit'))
    fireEvent.change(dialog.querySelector('textarea')!, { target: { value: '换好了' } })
    send()
    expect(await within(dialog).findByText('选一个原因')).toBeTruthy()
    expect(sent()).toBeUndefined()
    fireEvent.click(within(dialog).getByLabelText('在等别人'))
    send()
    await waitFor(() => expect(sent()?.body).toMatchObject({ result: '换好了', lateCode: 'waiting' }))
  })

  it('问 Head：打开和他的私聊，工作卡片放在输入框上方', async () => {
    const { asked } = open('/work', board())
    fireEvent.click(await screen.findByRole('button', { name: '问 Daniel' }))
    await waitFor(() => expect(useWorkCardDraft.getState().byConversation.d1).toMatchObject({ itemId: 'w1', title: '修摄像头', priority: 'urgent', status: 'doing', content: '先看电源' }))
    expect(asked.find((a) => a.method === 'POST' && a.url.endsWith('/api/chats'))?.body).toEqual({ userIds: ['u2'] })
  })

  it('Head 在「等我处理」直接通过；退回要写原因', async () => {
    const handedIn = work({ id: 'w2', title: '换投影线', assignee: 'a-kai', by: 'a-me', state: 'waiting', result: '换了' })
    const { asked } = open('/work', board({ head: true, queue: [handedIn] } as Partial<WorkBoard>, []))
    const row = (await screen.findByText('换投影线')).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: '退回' }))
    const dialog = document.querySelector<HTMLElement>('dialog.wk-dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '退回给 Kai', hidden: true }))
    expect(await within(dialog).findByText('写一句原因')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '取消', hidden: true }))
    fireEvent.click(within(row).getByRole('button', { name: '通过' }))
    await waitFor(() => expect(asked.filter((a) => a.url.includes('/decision')).map((a) => a.body)).toEqual([expect.objectContaining({ ok: true })]))
  })

  it('一般员工没有「派工作」', async () => {
    open('/work', board({ head: false }))
    await screen.findByText('修摄像头')
    expect(screen.queryByRole('button', { name: '派工作' })).toBeNull()
  })

  it('Head 派工作：没选人不能派，选了两个人一起派', async () => {
    const { asked } = open('/work', board({ head: true }))
    fireEvent.click(await screen.findByRole('button', { name: '派工作' }))
    const form = await screen.findByRole('dialog', { name: '派工作' })
    fireEvent.change(within(form).getByLabelText('做什么'), { target: { value: '盘点仓库' } })
    expect(await within(form).findByText('手上 2 项 · 1 项超时')).toBeTruthy()
    fireEvent.click(within(form).getByRole('button', { name: '派出去' }))
    expect(within(form).getByRole('alert').textContent).toBe('选派给谁')

    fireEvent.click(within(form).getByRole('checkbox', { name: /Chong Kai Xin/ }))
    expect(within(form).getByRole('button', { name: '派给 Kai Xin' })).toBeTruthy()
    fireEvent.click(within(form).getByRole('checkbox', { name: /Arjun/ }))
    // 别的部门先收着，按了才出来；那边只能交给 Head 去分
    expect(within(form).queryByText('Marketing')).toBeNull()
    fireEvent.click(within(form).getByRole('button', { name: /派给别的部门/ }))
    fireEvent.click(within(form).getByRole('checkbox', { name: '交给 Mei 去分' }))
    fireEvent.click(within(form).getByRole('button', { name: '派给 2 人、Marketing' }))

    await waitFor(() => expect(asked.find((a) => a.method === 'POST' && a.url === '/api/work/items')?.body).toEqual({
      entityId: 'e1', title: '盘点仓库', content: '', priority: 'normal', due: '2027-01-01', fileIds: [], userIds: ['a-kai', 'a-arj'], departmentIds: ['d2'],
    }))
    expect(await screen.findByText('「盘点仓库」已派给 2 人、Marketing')).toBeTruthy()
  })

  it('派给我部门的工作：按「派」分给人', async () => {
    const { asked } = open('/work', board({ head: true, toShare: [work({ id: 'w9', title: '换收据纸', state: 'department', assignee: null, department: 'd1' })], departments: { d1: 'IT' } }))
    fireEvent.click(await screen.findByRole('button', { name: '派' }))
    const form = await screen.findByRole('dialog', { name: '派给谁' })
    expect(within(form).queryByLabelText('做什么')).toBeNull()
    fireEvent.click(await within(form).findByRole('checkbox', { name: /Arjun/ }))
    fireEvent.click(within(form).getByRole('button', { name: '派给 Arjun' }))
    await waitFor(() => expect(asked.find((a) => a.url === '/api/work/items/assign')?.body).toEqual({ ids: ['w9'], userIds: ['a-arj'], departmentIds: [] }))
  })

  it('点聊天里的卡片：不在表里的那一项也打得开', async () => {
    const other = work({ id: 'w9', title: '还在做的', assignee: 'a-kai', by: 'a-me' })
    const { asked } = open('/work?item=w9', board({ opened: other }))
    expect(await screen.findByRole('heading', { name: '还在做的' })).toBeTruthy()
    expect(asked.some((a) => a.url.includes('/api/work?open=w9'))).toBe(true)
  })
})
