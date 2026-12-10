// 输入框里还没发的图片和文件，连同文件本身存在这台设备上（IndexedDB），刷新页面后放回原来的位置。
// 记着是谁的：只恢复当前登录的人的，别人的顺手删掉；退出登录全清。
// 浏览器不让用 IndexedDB（无痕模式、禁用网站数据）时什么都不存，和以前一样刷新就没了。
import type { Attachment } from '../api/types'

const DB = 'chat-drafts'
const STORE = 'attachments'

export interface StoredDraft {
  key: string
  owner: string
  conversationId: string
  /** 在这个会话的草稿里排第几（夹在字中间的图片靠它对上字里的位置） */
  order: number
  name: string
  type: string
  file: Blob
  /** 已经传好的：服务器上的文件。没发出去的上传服务器 24 小时后会删 */
  attachment?: Attachment
  uploadedAt?: number
}

let opening: Promise<IDBDatabase | null> | null = null

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'key' })
        store.createIndex('conversation', ['owner', 'conversationId'])
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

/** 在一个事务里改；出错就算了（草稿只是方便，存不下不影响发消息） */
async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = await open()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      change(tx.objectStore(STORE))
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** 这个人在这个会话里的草稿整个换成 list（空的就是删光） */
export function saveConversation(owner: string, conversationId: string, list: StoredDraft[]): Promise<void> {
  return write((store) => {
    const req = store.index('conversation').getAllKeys([owner, conversationId])
    req.onsuccess = () => {
      for (const key of req.result) store.delete(key)
      for (const d of list) store.put(d)
    }
  })
}

/** 读出这个人的所有草稿；别人的删掉 */
export async function loadFor(owner: string): Promise<StoredDraft[]> {
  const db = await open()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      const mine: StoredDraft[] = []
      const req = store.openCursor()
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) return
        const d = cursor.value as StoredDraft
        if (d.owner === owner) mine.push(d)
        else cursor.delete()
        cursor.continue()
      }
      tx.oncomplete = () => resolve(mine)
      tx.onerror = () => resolve([])
      tx.onabort = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export function clearAll(): Promise<void> {
  return write((store) => store.clear())
}
