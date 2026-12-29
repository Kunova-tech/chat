/**
 * 「下载」列表记的东西：谁下的、哪个文件、下了多少、下完没有。只存在这台电脑上（userData 里的 downloads.json）。
 * 这里只管记和算，读写文件、真的下载在 main.ts。
 */

export type DownloadState = 'active' | 'done' | 'failed'

export interface DownloadRecord {
  id: string
  /** 谁下的（账号 id）：同一台电脑换人登录，各看各的 */
  owner: string
  /** 站内地址（/api/files/…），网页靠它知道是哪个文件，重试也用它；不是从服务器下的是空的，不能重试 */
  url: string
  name: string
  path: string
  /** 一共多大，不知道（边打包边下的 zip）是 0 */
  size: number
  received: number
  state: DownloadState
  /** 开始下的时间（毫秒） */
  at: number
  /** 下完了，但文件已经被删掉、移走。不存盘，每次现看 */
  missing?: boolean
}

/** 给网页看的：不带存在哪个文件夹 */
export type DownloadView = Omit<DownloadRecord, 'owner' | 'path' | 'missing'> & { missing: boolean }

/** 最多记这么多条，更早的丢掉 */
export const MAX_RECORDS = 200

/** 账号 id：只认短的字母数字和横线 */
export function isOwner(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(value)
}

export class DownloadBook {
  /** 新的在前 */
  private records: DownloadRecord[] = []

  constructor(saved?: string) {
    if (saved) this.records = parse(saved)
  }

  /** 开始下（或者重试同一条）：排到最前面 */
  start(record: Omit<DownloadRecord, 'state' | 'received' | 'missing'>): void {
    this.records = this.records.filter((r) => r.id !== record.id)
    this.records.unshift({ ...record, received: 0, state: 'active' })
    // 正在下的不丢
    this.records = this.records.filter((r, i) => i < MAX_RECORDS || r.state === 'active')
  }

  get(id: string): DownloadRecord | undefined {
    return this.records.find((r) => r.id === id)
  }

  update(id: string, change: Partial<Pick<DownloadRecord, 'received' | 'size' | 'state' | 'missing'>>): void {
    const record = this.get(id)
    if (record) Object.assign(record, change)
  }

  remove(id: string): void {
    this.records = this.records.filter((r) => r.id !== id)
  }

  /** 清空这个人的记录（文件留着），正在下的留着。返回清掉的 */
  clear(owner: string): DownloadRecord[] {
    const gone = this.records.filter((r) => r.owner === owner && r.state !== 'active')
    this.records = this.records.filter((r) => !gone.includes(r))
    return gone
  }

  of(owner: string): DownloadRecord[] {
    return this.records.filter((r) => r.owner === owner)
  }

  view(owner: string): DownloadView[] {
    return this.of(owner).map(({ id, url, name, size, received, state, at, missing }) => ({
      id, url, name, size, received, state, at, missing: missing === true,
    }))
  }

  get active(): number {
    return this.records.filter((r) => r.state === 'active').length
  }

  /** 任务栏按钮上的进度：正在下的几个加起来。没有在下的是 -1，有不知道多大的是 2（来回滚动） */
  taskbarProgress(): number {
    const active = this.records.filter((r) => r.state === 'active')
    if (active.length === 0) return -1
    if (active.some((r) => r.size <= 0)) return 2
    return active.reduce((n, r) => n + r.received, 0) / active.reduce((n, r) => n + r.size, 0)
  }

  serialize(): string {
    return JSON.stringify(this.records.map(({ missing: _missing, ...r }) => r))
  }
}

function parse(saved: string): DownloadRecord[] {
  try {
    const value: unknown = JSON.parse(saved)
    if (!Array.isArray(value)) return []
    return value
      .filter(isRecord)
      .slice(0, MAX_RECORDS)
      // 上次没下完就退出了
      .map((r) => (r.state === 'active' ? { ...r, state: 'failed' as const } : r))
  } catch {
    return []
  }
}

function isRecord(value: unknown): value is DownloadRecord {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return (
    typeof r.id === 'string' && isOwner(r.owner) && typeof r.url === 'string' && typeof r.name === 'string' && typeof r.path === 'string' &&
    typeof r.size === 'number' && typeof r.received === 'number' && typeof r.at === 'number' &&
    (r.state === 'active' || r.state === 'done' || r.state === 'failed')
  )
}

/** 从自己网站下的，留下站内地址（路径加参数）；别的（blob:、data:、别的网站）是空的 */
export function sitePath(url: string, appUrl: string): string {
  try {
    const u = new URL(url)
    return u.origin === new URL(appUrl).origin && u.protocol.startsWith('http') ? u.pathname + u.search : ''
  } catch {
    return ''
  }
}
