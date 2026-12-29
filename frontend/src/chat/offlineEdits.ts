// 断网时改的文件（ADR-0040）：编辑器断线后不锁，整份内容存在这台设备上（IndexedDB），连上网后交给后端存成新的一版。
// 文件还开着时由 FileEditor 自己传（传完重新打开最新的一版）；关掉了的、上次关掉 Chat 时没传完的，由这里隔一会儿试一次。
// 记着是谁的：换了人登录就丢掉，退出登录也丢掉（和没发出去的消息一样）；被服务器请出去时留着，同一个人再登录接着传。
import { create } from 'zustand'
import { api, ApiError } from '../api/client'
import { uuid } from '../lib/uuid'

const DB = 'chat-offline-edits'
const STORE = 'edits'
/** 关掉了的隔多久试一次 */
const EVERY_MS = 15_000
/** 一直有人开着，等这么久就另存一份 */
export const BUSY_MS = 90_000

export interface OfflineEdit {
  id: string
  owner: string
  /** /api/files/<id> 或 /api/drive/items/<id> */
  url: string
  name: string
  lang: string
  /** 断网前打开的是第几版 */
  base: number
  /** 什么时候断的 */
  since: number
  /** 这份内容的编号：传到一半断了、其实已经存好的，再传时服务器认得出来 */
  send: string
  content: string
}

export interface OfflineResult {
  copied: boolean
  name: string
  mine: boolean
}

export type OfflineNote = { id: string; name: string } & ({ kind: 'saved' } | { kind: 'copied'; copy: string; mine: boolean } | { kind: 'failed'; error: unknown })

/** 关掉以后才传好的、传不了的：在角上说一声（app/OfflineEditsNote） */
export const useOfflineNotes = create<{ notes: OfflineNote[] }>(() => ({ notes: [] }))
export const noteOffline = (note: OfflineNote) =>
  useOfflineNotes.setState((s) => ({ notes: [...s.notes.filter((n) => n.id !== note.id), note] }))
export const dismissOffline = (id: string) => useOfflineNotes.setState((s) => ({ notes: s.notes.filter((n) => n.id !== id) }))

let opening: Promise<IDBDatabase | null> | null = null
let owner: string | null = null
let timer: number | undefined
let running = false
/** 这一页里编辑器还开着的，由它自己传 */
const held = new Set<string>()
/** 从什么时候开始一直有人开着 */
const busySince = new Map<string, number>()
/** 传不了的（内容不对、空间满了）：这次打开期间不再试 */
const stuck = new Set<string>()

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

/** 返回存成了没有 */
async function write(change: (store: IDBObjectStore) => void): Promise<boolean> {
  const db = await open()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      change(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

async function all(): Promise<OfflineEdit[]> {
  const db = await open()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).getAll()
      req.onsuccess = () => resolve(req.result as OfflineEdit[])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

const remove = (id: string) => write((store) => store.delete(id))
const lockName = (id: string) => `chat-offline-edit:${id}`

/** 问一下能不能存成新的一版。顺便知道网络、后端、文档服务器是不是都好了 */
export const askOffline = async (e: Pick<OfflineEdit, 'url' | 'base' | 'since'>) =>
  (await api<{ state: 'save' | 'busy' | 'copy' }>(`${e.url}/offline?base=${e.base}&away=${Math.max(0, Date.now() - e.since)}`)).state

/** 交给后端。copy：不等别人关掉了，另存一份 */
export function sendOffline(e: OfflineEdit, copy: boolean): Promise<OfflineResult> {
  const form = new FormData()
  form.set('base', String(e.base))
  form.set('away', String(Math.max(0, Date.now() - e.since)))
  form.set('send', e.send)
  form.set('name', e.name)
  form.set('lang', e.lang)
  form.set('copy', String(copy))
  form.set('file', new Blob([e.content]), 'content.bin')
  return api<OfflineResult>(`${e.url}/offline`, { method: 'POST', body: form })
}

/** 过一会儿再试就可能好的：没有网络、服务器或文档服务器在重启、还有人开着、登录过期了 */
export const tryLater = (e: unknown) =>
  !(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 401 || e.status === 429 || e.code === 'offline_busy' || e.code === 'csrf_invalid'

/** 编辑器断线了：这一份从现在起由它管，release 之后才轮到这里传 */
export function holdOffline(from: Pick<OfflineEdit, 'url' | 'name' | 'lang' | 'base'>) {
  const edit: OfflineEdit = { ...from, id: uuid(), owner: owner ?? '', since: Date.now(), send: '', content: '' }
  let saving: Promise<boolean> = Promise.resolve(true)
  let release = () => {}
  held.add(edit.id)
  // 别的标签页也会试着传：开着的时候锁住，不让它们拿去（局域网 IP 上没有这个接口，只能靠上面的 held）
  void navigator.locks?.request(lockName(edit.id), () => new Promise<void>((done) => {
    release = done
    if (!held.has(edit.id)) done()
  }))
  return {
    edit,
    /** 存下最新的内容，返回存成了没有 */
    keep(content: string) {
      edit.content = content
      edit.send = uuid()
      const now = { ...edit }
      saving = saving.then(() => write((store) => store.put(now)))
      return saving
    },
    /** 传好了，这台设备上的不用留了 */
    async sent() {
      edit.content = ''
      await saving
      await remove(edit.id)
    },
    /** 编辑器关掉了：等存好，剩下的由 uploadLater 传 */
    async release() {
      await saving
      held.delete(edit.id)
      release()
      if (edit.content) kick()
    },
  }
}
export type HeldOffline = ReturnType<typeof holdOffline>

/** 传一份关掉了的。返回 false 是还要再试 */
async function upload(e: OfflineEdit): Promise<boolean> {
  try {
    const state = await askOffline(e)
    if (state === 'busy') {
      const from = busySince.get(e.id) ?? Date.now()
      busySince.set(e.id, from)
      if (Date.now() - from < BUSY_MS) return false
    } else busySince.delete(e.id)
    const made = await sendOffline(e, state === 'busy')
    await remove(e.id)
    noteOffline({ id: e.id, name: e.name, ...(made.copied ? { kind: 'copied', copy: made.name, mine: made.mine } : { kind: 'saved' }) })
    return true
  } catch (error) {
    if (tryLater(error)) return false
    stuck.add(e.id)
    noteOffline({ id: e.id, name: e.name, kind: 'failed', error })
    return true
  }
}

async function run() {
  if (running || owner === null) return
  running = true
  let left = false
  try {
    for (const e of await all()) {
      if (e.owner !== owner || held.has(e.id) || stuck.has(e.id)) continue
      if (!navigator.onLine) left = true
      else if (!navigator.locks) left = !(await upload(e)) || left
      else await navigator.locks.request(lockName(e.id), { ifAvailable: true }, async (lock) => {
        // 拿到锁时可能刚被别的标签页传掉
        if (!lock) left = true
        else if ((await all()).some((x) => x.id === e.id)) left = !(await upload(e)) || left
      })
    }
  } finally {
    running = false
    window.clearTimeout(timer)
    if (left) timer = window.setTimeout(() => void run(), EVERY_MS)
  }
}

const kick = () => void run()

/** 知道登录的是谁以后：上次没传完的接着传，别人的丢掉 */
export function keepOfflineEditsFor(userId: string) {
  if (owner === userId) return
  if (owner === null) window.addEventListener('online', kick)
  owner = userId
  void write((store) => {
    const req = store.openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return
      if ((cursor.value as OfflineEdit).owner !== userId) cursor.delete()
      cursor.continue()
    }
  }).then(kick)
}

/** 退出登录：没传上去的丢掉 */
export function forgetOfflineEdits() {
  owner = null
  window.clearTimeout(timer)
  window.removeEventListener('online', kick)
  useOfflineNotes.setState({ notes: [] })
  void write((store) => store.clear())
}
