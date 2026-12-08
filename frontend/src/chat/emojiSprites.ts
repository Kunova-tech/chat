// 表情面板里的表情用拼图显示，不直接用字。
// Windows 的彩色表情字体（Segoe UI Emoji）画起来很慢，浏览器又不把画好的存下来：每点一次分类，屏幕上 60 多个表情要重画，
// 要卡 200 多毫秒。所以像 Teams 一样：后台线程（emojiSprite.worker.ts）用这台设备自己的字体把表情一批批画成拼图，
// 画好前那一格显示加载占位；画好的拼图存在本机（IndexedDB），以后打开直接用。拼图里只有表情图案，没有别的东西。
import { create } from 'zustand'
import type { EmojiSet } from './emoji'

/** 一张拼图每行几个、几行（一张 48 个表情） */
export const SPRITE_COLS = 8
export const SPRITE_ROWS = 6
const PER_SPRITE = SPRITE_COLS * SPRITE_ROWS
/** 拼图里每格画多大（显示时缩小一半，高分屏也清楚） */
const CELL_PX = 48
/** 画法变了就加一，各设备会重画 */
const SPRITE_VERSION = 1

export interface SpritePosition {
  sprite: number
  col: number
  row: number
}

/** 画拼图和存拼图的地方。浏览器里是后台线程和 IndexedDB，测试里换成假的 */
export interface SpriteBackend {
  draw(list: string[]): Promise<Blob>
  load(key: string): Promise<Blob | undefined>
  save(key: string, blob: Blob): Promise<void>
  /** 删掉不是这个前缀的旧拼图（换了版本、换了浏览器） */
  prune(prefix: string): Promise<void>
}

/** 画好的拼图：第几张 → 图片地址。failed：画不出来，面板退回用字显示 */
export const useEmojiSprites = create<{ urls: Record<number, string>; failed: boolean }>(() => ({ urls: {}, failed: false }))

export class SpriteLoader {
  private readonly positions = new Map<string, SpritePosition>()
  private readonly sprites: string[][] = []
  private queue: number[] = []
  private running = false
  private readonly backend: SpriteBackend
  private readonly prefix: string
  private readonly toUrl: (blob: Blob) => string

  constructor(set: EmojiSet, backend: SpriteBackend, prefix: string, toUrl = (blob: Blob) => URL.createObjectURL(blob)) {
    this.backend = backend
    this.prefix = prefix
    this.toUrl = toUrl
    set.categories.flatMap((c) => c.list).forEach(({ emoji }, i) => {
      const sprite = Math.floor(i / PER_SPRITE)
      const at = i % PER_SPRITE
      this.positions.set(emoji, { sprite, col: at % SPRITE_COLS, row: Math.floor(at / SPRITE_COLS) })
      ;(this.sprites[sprite] ??= []).push(emoji)
    })
    void backend.prune(prefix).catch(() => {})
  }

  /** 这个表情在哪张拼图的哪一格；不在全套里（比如很老的最近用过）为 undefined，用字显示 */
  position(emoji: string): SpritePosition | undefined {
    return this.positions.get(emoji)
  }

  /** 这些表情要用到哪几张拼图，按出现顺序 */
  spritesOf(emojis: string[]): number[] {
    const out: number[] = []
    for (const e of emojis) {
      const p = this.positions.get(e)
      if (p && !out.includes(p.sprite)) out.push(p.sprite)
    }
    return out
  }

  get count(): number {
    return this.sprites.length
  }

  /** 要这几张拼图，排到最前面（正在看的分类先画）；已经有了的不再画 */
  want(sprites: number[]) {
    const { urls } = useEmojiSprites.getState()
    const fresh = sprites.filter((s) => urls[s] === undefined && this.sprites[s])
    this.queue = [...fresh, ...this.queue.filter((s) => !fresh.includes(s))]
    void this.pump()
  }

  private async pump() {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length) {
        const sprite = this.queue.shift()!
        if (useEmojiSprites.getState().urls[sprite] !== undefined) continue
        const key = `${this.prefix}|${sprite}`
        let blob = await this.backend.load(key).catch(() => undefined)
        if (!blob) {
          blob = await this.backend.draw(this.sprites[sprite])
          void this.backend.save(key, blob).catch(() => {})
        }
        const url = this.toUrl(blob)
        useEmojiSprites.setState((s) => ({ urls: { ...s.urls, [sprite]: url } }))
      }
    } catch {
      // 后台画不出来（老浏览器、字体有问题）：整个面板退回用字显示，慢一点但能用
      this.queue = []
      useEmojiSprites.setState({ failed: true })
    } finally {
      this.running = false
    }
  }
}

/** 浏览器能在后台线程画图才用拼图（测试环境、很老的浏览器不能，就直接用字） */
export function spritesSupported(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
    && typeof OffscreenCanvas.prototype.convertToBlob === 'function'
}

let loader: SpriteLoader | null = null

/** 整个页面共用一个（画好的拼图一直留着，下次打开面板不用再等） */
export function spriteLoader(set: EmojiSet | null): SpriteLoader | null {
  if (!set || !spritesSupported()) return null
  loader ??= new SpriteLoader(set, browserBackend(), `v${SPRITE_VERSION}|${set.byEmoji.size}|${navigator.userAgent}`)
  return loader
}

/** 拼图在页面上的样子：每格显示的大小，和 chat.css 的 .emoji-sprite 一样 */
export const SPRITE_SHOW_PX = 28

function browserBackend(): SpriteBackend {
  let worker: Worker | null = null
  let nextId = 0
  const waiting = new Map<number, { ok: (blob: Blob) => void; fail: (err: Error) => void }>()
  const getWorker = () => {
    if (worker) return worker
    worker = new Worker(new URL('./emojiSprite.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
      const job = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      if (e.data.blob) job?.ok(e.data.blob)
      else job?.fail(new Error(e.data.error ?? 'draw failed'))
    }
    worker.onerror = () => {
      for (const job of waiting.values()) job.fail(new Error('worker failed'))
      waiting.clear()
    }
    return worker
  }

  let db: Promise<IDBDatabase> | null = null
  const store = async (mode: IDBTransactionMode) => {
    db ??= new Promise((ok, fail) => {
      const req = indexedDB.open('chat-emoji', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('sprites')
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
    return (await db).transaction('sprites', mode).objectStore('sprites')
  }
  const done = <T>(req: IDBRequest<T>) => new Promise<T>((ok, fail) => {
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error)
  })

  return {
    draw: (list) => new Promise((ok, fail) => {
      const id = nextId++
      waiting.set(id, { ok, fail })
      getWorker().postMessage({ id, list, cols: SPRITE_COLS, size: CELL_PX })
    }),
    load: async (key) => (await done((await store('readonly')).get(key))) as Blob | undefined,
    save: async (key, blob) => {
      await done((await store('readwrite')).put(blob, key))
    },
    prune: async (prefix) => {
      const keys = await done((await store('readonly')).getAllKeys())
      const old = keys.filter((k) => !String(k).startsWith(`${prefix}|`))
      if (!old.length) return
      const s = await store('readwrite')
      await Promise.all(old.map((k) => done(s.delete(k))))
    },
  }
}
