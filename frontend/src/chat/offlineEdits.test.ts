import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiError } from '../api/client'

const calls: { url: string; form?: FormData }[] = []
let answer: (url: string, init?: RequestInit) => unknown
vi.mock('../api/client', async (load) => ({
  ...(await load<typeof import('../api/client')>()),
  api: async (url: string, init?: RequestInit) => {
    calls.push({ url, form: init?.body as FormData | undefined })
    return answer(url, init)
  },
}))

// 每次 load 当成重新打开网页：上一页的监听要拿掉，它才不会也跟着传
let listening: EventListener[] = []
const add = window.addEventListener.bind(window)
vi.spyOn(window, 'addEventListener').mockImplementation((type: string, on: EventListenerOrEventListenerObject, how?: boolean | AddEventListenerOptions) => {
  if (type === 'online') listening.push(on as EventListener)
  add(type, on, how)
})
const load = async () => {
  for (const on of listening) window.removeEventListener('online', on)
  listening = []
  vi.resetModules()
  return import('./offlineEdits')
}
const file = { url: '/api/drive/items/f1', name: '补货.xlsx', lang: 'zh', base: 3 }
const sent = () => calls.filter((c) => c.form)

beforeEach(() => {
  calls.length = 0
  answer = (_url, init) => (init?.method === 'POST' ? { copied: false, name: '补货.xlsx', mine: false } : { state: 'save' })
})
afterEach(async () => {
  ;(await load()).forgetOfflineEdits()
  await new Promise((done) => setTimeout(done, 20))
})

test('kept on the device after Chat is closed, and uploaded the next time', async () => {
  answer = () => {
    throw new ApiError(0, 'network')
  }
  const before = await load()
  before.keepOfflineEditsFor('me')
  const held = before.holdOffline(file)
  expect(await held.keep('XLSY;1')).toBe(true)
  await held.keep('XLSY;2')
  await held.release()
  // 等它试过、没连上
  await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0))
  await new Promise((done) => setTimeout(done, 20))

  answer = (_url, init) => (init?.method === 'POST' ? { copied: true, name: '补货（林静断网时改的）.xlsx', mine: true } : { state: 'copy' })
  calls.length = 0
  const after = await load()
  after.keepOfflineEditsFor('me')
  await vi.waitFor(() => expect(after.useOfflineNotes.getState().notes).toHaveLength(1))
  expect(after.useOfflineNotes.getState().notes[0]).toMatchObject({ kind: 'copied', copy: '补货（林静断网时改的）.xlsx' })
  expect(calls[0].url).toMatch(/^\/api\/drive\/items\/f1\/offline\?base=3&away=\d+$/)
  // 传的是最后一次的内容，传过就不再传
  expect(sent()).toHaveLength(1)
  expect(await (sent()[0].form!.get('file') as Blob).text()).toBe('XLSY;2')
  const again = await load()
  calls.length = 0
  again.keepOfflineEditsFor('me')
  await new Promise((done) => setTimeout(done, 60))
  expect(calls).toHaveLength(0)
})

test('while the editor is open it is left alone; someone else signing in drops it', async () => {
  const m = await load()
  m.keepOfflineEditsFor('me')
  const held = m.holdOffline(file)
  await held.keep('XLSY;1')
  window.dispatchEvent(new Event('online'))
  await new Promise((done) => setTimeout(done, 60))
  expect(calls).toHaveLength(0)

  const other = await load()
  other.keepOfflineEditsFor('someone-else')
  await new Promise((done) => setTimeout(done, 60))
  const back = await load()
  back.keepOfflineEditsFor('me')
  await new Promise((done) => setTimeout(done, 60))
  expect(calls).toHaveLength(0)
})

test('a refusal is shown and the changes stay on the device', async () => {
  answer = (_url, init) => {
    if (init?.method === 'POST') throw new ApiError(409, 'drive_full')
    return { state: 'save' }
  }
  const m = await load()
  m.keepOfflineEditsFor('me')
  const held = m.holdOffline(file)
  await held.keep('XLSY;1')
  await held.release()
  await vi.waitFor(() => expect(m.useOfflineNotes.getState().notes[0]).toMatchObject({ kind: 'failed' }))
  answer = (_url, init) => (init?.method === 'POST' ? { copied: false, name: '补货.xlsx', mine: false } : { state: 'save' })
  const next = await load()
  next.keepOfflineEditsFor('me')
  await vi.waitFor(() => expect(next.useOfflineNotes.getState().notes[0]).toMatchObject({ kind: 'saved' }))
})
