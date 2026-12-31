import { useState, type RefObject } from 'react'
import type { LateCode, WorkFile, WorkTargets } from '../api/work'

export interface Draft {
  title?: string
  content?: string
  priority?: string
  files?: WorkFile[]
  result?: string
  code?: LateCode
  note?: string
  due?: string
  to?: WorkTargets
  entityId?: string
}
/** 不小心关掉弹窗，写过的还在；点「取消」才不要 */
export type Drafts = RefObject<Map<string, Draft>>

/** 做成了就关掉、草稿也不要了；没成功弹窗留着，错误写在页面底下的提示里 */
export type Save = Promise<boolean>

export function useForm(drafts: Drafts, key: string, onClose: () => void) {
  const [draft] = useState<Draft>(() => drafts.current.get(key) ?? {})
  const [busy, setBusy] = useState(false)
  const [need, setNeed] = useState('')
  return {
    draft, busy, need, setNeed,
    leave: (now: Draft) => {
      drafts.current.set(key, now)
      onClose()
    },
    drop: () => {
      drafts.current.delete(key)
      onClose()
    },
    send: async (save: () => Save) => {
      setBusy(true)
      const done = await save()
      setBusy(false)
      if (!done) return
      drafts.current.delete(key)
      onClose()
    },
  }
}
