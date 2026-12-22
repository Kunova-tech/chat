// public/push-sw.js 不是模块：在假的 service worker 环境里跑一遍，看推送来了弹什么
import { expect, it, vi } from 'vitest'
import code from '../../public/push-sw.js?raw'

async function receive(userAgent: string, data: object, shown: NotificationOptions[] = []) {
  const order: string[] = []
  const handlers: Record<string, (e: unknown) => void> = {}
  const old = { close: () => order.push('close') }
  const self = {
    navigator: { userAgent },
    location: { origin: 'https://chat.test' },
    clients: { matchAll: () => Promise.resolve([]) },
    registration: {
      getNotifications: vi.fn(() => Promise.resolve([old])),
      // 和浏览器一样：不出声又带振动就报错
      showNotification: vi.fn((_title: string, options: NotificationOptions & { vibrate?: number[] }) => {
        if (options.silent && options.vibrate !== undefined) return Promise.reject(new TypeError('silent with vibrate'))
        shown.push(options)
        return Promise.resolve(void order.push('show'))
      }),
    },
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
  }
  new Function('self', code)(self)
  let work: Promise<unknown> = Promise.resolve()
  handlers.push({ data: { json: () => data }, waitUntil: (p: Promise<unknown>) => (work = p) })
  await work
  return order
}

const call = { type: 'call', title: '张伟 来电', tag: 'c1', callId: 'k1' }

it('on iPhone, takes the old notice down first so a repeated call alerts again', async () => {
  expect(await receive('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', call)).toEqual(['close', 'show'])
})

it('elsewhere, the new notice simply replaces the old one', async () => {
  expect(await receive('Mozilla/5.0 (Windows NT 10.0) Chrome/140 Edg/140', call)).toEqual(['show'])
})

it('a silent call still shows, without vibration; a normal one vibrates', async () => {
  const shown: (NotificationOptions & { vibrate?: number[] })[] = []
  const chrome = 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile'
  expect(await receive(chrome, { ...call, sound: 'off' }, shown)).toEqual(['show'])
  expect(await receive(chrome, { ...call, sound: 'default' }, shown)).toEqual(['show'])
  expect(shown.map((o) => [o.silent, o.vibrate !== undefined])).toEqual([
    [true, false],
    [false, true],
  ])
})
