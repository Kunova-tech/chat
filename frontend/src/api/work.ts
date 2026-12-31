// 「工作」：AIOS 派的工作，在 chat 里看和做（ADR-0044）。工作都存在 AIOS，这里拿到的、做的都由后端转过去。见 docs/api/openapi.yaml 的 work
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { api, patch, post, put } from './client'

export type WorkState = 'listed' | 'department' | 'doing' | 'waiting' | 'done'
export type LateCode = 'waiting' | 'busy' | 'harder' | 'interrupted' | 'other'
export type Every = 'day' | 'week' | 'month'

export interface WorkFile {
  id: string
  name: string
  contentType: string
  size: number
}

export interface WorkStep {
  id: string | null
  text: string
  done: boolean
}

/** 日期都是公司那边的 yyyy-mm-dd，人都是 AIOS 的 id（换成 chat 的人看 WorkBoard.chat） */
export interface WorkItem {
  id: string
  entityId: string
  state: WorkState
  /** 自己加的：能改、能删，做完也要 Head 验收 */
  own: boolean
  title: string
  content: string | null
  /** urgent、important、normal，或者自己加的优先级的 id */
  priority: string
  due: string
  firstDue: string | null
  /** 自己排在哪天做 */
  plan: string | null
  steps: WorkStep[]
  result: string | null
  finished: string | null
  returnReason: string | null
  wasLate: boolean
  lateCode: LateCode | null
  lateNote: string | null
  /** 这个期限已经说过为什么超时了 */
  lateKnown: boolean
  /** 申请延期；refusal 有字就是没同意 */
  ask: { to: string; code: LateCode; note: string | null; refusal: string | null } | null
  cycle: { every: Every; anchor: string } | null
  handed: { from: string; at: string; due: string | null } | null
  assignee: string | null
  department: string | null
  by: string
  at: string
  files: WorkFile[]
  proof: WorkFile[]
}

export interface WorkPerson {
  id: string
  name: string
}

export interface WorkPriority {
  id: string
  name: string
  color: string
  order: number
}

export interface WorkBoard {
  mine: { today: string; me: string; entityId: string | null; people: WorkPerson[]; items: WorkItem[]; priorities: WorkPriority[] }
  /** 能不能派工作：公司老板，或者职位是 L0 到 L4 */
  head: boolean
  /** 等我验收、等我回复延期的（Head 才有） */
  queue: WorkItem[]
  /** 派给我的部门、还没分的 */
  toShare: WorkItem[]
  /** 我的人超时了的 */
  late: WorkItem[]
  /** 要离职、换部门，工作还没交接的 */
  leaving: { person: string; kind: 'leave' | 'move' | 'left'; on: string | null; open: number }[]
  people: WorkPerson[]
  priorities: WorkPriority[]
  departments: Record<string, string>
  /** AIOS 的人 → chat 的人（邮箱一样的） */
  chat: Record<string, string>
  /** 有新变化、还没点开看过的 */
  fresh: string[]
  /** 指名要看的那一项（?open=），可能不在上面任何一组里；看不到就是 null */
  opened?: WorkItem | null
}

/** 派工作的弹窗用的：这家公司里能派给谁 */
export interface WorkTeam {
  today: string
  me: string
  entityId: string
  /** 能在哪几家公司派，多半只有一家 */
  entities: { id: string; name: string }[]
  /** mine：我管的部门。heads：交给这个部门时由谁去分 */
  departments: { id: string; name: string; mine: boolean; heads: string[] }[]
  /** assignable 是 false 的只是部门的 Head，写名字用。open、late：手上几项、超时几项 */
  people: (WorkPerson & {
    departmentId: string | null
    assignable: boolean
    open: number
    late: number
    departure: { kind: 'leave' | 'move'; on: string } | null
  })[]
  priorities: WorkPriority[]
  chat: Record<string, string>
}

export interface WorkTargets {
  userIds: string[]
  departmentIds: string[]
}

export interface WorkEvent {
  kind: string
  actor: string | null
  at: string
  detail: Record<string, unknown>
}

/** undo 有值就能撤销一次 */
export interface WorkChanged {
  undo: string | null
  count: number
  skipped: number
  /** 派到别的部门时，那边哪几位 Head 也会知道 */
  told?: string[]
}

export interface LateReason {
  lateCode?: LateCode
  lateNote?: string
}

export interface WorkContent {
  title: string
  content?: string
  priority: string
  due: string
  fileIds?: string[]
}

export const workKey = ['work'] as const
export const workSummaryKey = ['work', 'summary'] as const
export const workBoardKey = ['work', 'board'] as const

interface Summary {
  enabled: boolean
  unread: number
}

/** 有没有「工作」这一格、上面的红色数字。有变化时服务器推 work.changed；接口出错当作没有 */
export function useWorkSummary(): Summary {
  const { data } = useQuery({ queryKey: workSummaryKey, queryFn: () => api<Summary>('/api/work/summary'), staleTime: 60_000 })
  return { enabled: data?.enabled === true, unread: data?.unread ?? 0 }
}

/** 整页要的都在这里。开着的时候几分钟也重新拿一次：过了半夜，今天、超时要跟着变 */
export const useWorkBoard = () =>
  useQuery({ queryKey: workBoardKey, queryFn: () => api<WorkBoard>('/api/work'), staleTime: 10_000, refetchInterval: 5 * 60_000 })

/** 从聊天里的卡片点进来的那一项不在工作表里（比如 Head 看还在做的）：整页带着它重新要一次 */
export const useWorkOpened = (id: string | null) =>
  useQuery({ queryKey: [...workBoardKey, id], queryFn: () => api<WorkBoard>(`/api/work?open=${encodeURIComponent(id ?? '')}`), enabled: id !== null, staleTime: 10_000 })

/** 弹窗开着才拿，每次都拿新的：手上几项一直在变 */
export const useWorkTeam = (entityId: string | null) =>
  useQuery({
    queryKey: ['work-team', entityId],
    queryFn: () => api<WorkTeam>(`/api/work/team${entityId ? `?entityId=${encodeURIComponent(entityId)}` : ''}`),
    gcTime: 0,
    refetchOnWindowFocus: false,
  })

/** 一项工作发生过的事。工作变了（状态、期限、退回……）就重新拿 */
export const useWorkLog = (item: WorkItem) =>
  useQuery({ queryKey: [...workKey, 'log', item.id, item], queryFn: () => api<WorkEvent[]>(`/api/work/items/${item.id}/log`) })

/** 打开「工作」：红色数字没了，每一项的红点还在 */
export function seeWork(client: QueryClient) {
  client.setQueryData<Summary>(workSummaryKey, (old) => old && { ...old, unread: 0 })
  void post('/api/work/seen').catch(() => undefined)
}

/** 点开了一项：它的红点没了 */
export function openedWork(client: QueryClient, id: string) {
  client.setQueryData<WorkBoard>(workBoardKey, (old) => old && { ...old, fresh: old.fresh.filter((x) => x !== id) })
  void post(`/api/work/items/${id}/opened`).catch(() => undefined)
}

export const workApi = {
  add: (entityId: string, work: WorkContent) => post<WorkChanged>('/api/work/own', { entityId, ...work }),
  /** 派工作：每人一份 */
  give: (entityId: string, work: WorkContent, to: WorkTargets) => post<WorkChanged>('/api/work/items', { entityId, ...work, ...to }),
  /** 把派给我部门的那一项分给人 */
  share: (id: string, to: WorkTargets) => post<WorkChanged>('/api/work/items/assign', { ids: [id], ...to }),
  edit: (id: string, change: Partial<WorkContent> & LateReason) => patch<WorkChanged>('/api/work/items', { ids: [id], ...change }),
  plan: (id: string, on: string) => post<WorkChanged>('/api/work/items/plan', { ids: [id], on }),
  remove: (id: string) => post<WorkChanged>('/api/work/items/remove', { ids: [id] }),
  steps: (id: string, steps: WorkStep[]) => put<unknown>(`/api/work/items/${id}/steps`, { steps }),
  submit: (id: string, body: { result: string; fileIds: string[] } & LateReason) => post<unknown>(`/api/work/items/${id}/submit`, body),
  withdraw: (id: string) => post<unknown>(`/api/work/items/${id}/withdraw`),
  extend: (id: string, body: { to: string; code: LateCode; note?: string }) => post<unknown>(`/api/work/items/${id}/extension`, body),
  /** 通过、同意（ok），或者退回、不同意（要写原因） */
  decide: (id: string, ok: boolean, reason?: string) => post<unknown>(`/api/work/items/${id}/decision`, { ok, reason }),
  undo: (ticket: string) => post<void>(`/api/work/undo/${ticket}`),
  upload: (entityId: string, file: File) =>
    api<WorkFile>(`/api/work/files?${new URLSearchParams({ entityId, name: file.name })}`, {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': 'application/octet-stream' },
    }),
  /** 下载地址；服务器一律当附件给，要在页面里显示的先取成 blob */
  fileUrl: (id: string) => `/api/work/files/${id}`,
}
