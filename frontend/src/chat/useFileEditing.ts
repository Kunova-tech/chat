import { useCallback, useEffect, useRef, useState } from 'react'
import type { FileEditorHandle } from './FileEditor'

/** 编辑器等了很久没出来，停在哪一步：1 问后端要配置，2 编辑器的外框没出来，3 编辑器的程序没下完 */
export class EditorTimeout extends Error {
  readonly step: number
  constructor(step: number) {
    super('timeout')
    this.step = step
  }
}

/** 断网了（ADR-0040）：away 改动存在这台设备上，unsaved 这台设备存不下，waiting 连上了、等文件空下来，sending 正在传 */
export type OfflineState = 'away' | 'unsaved' | 'waiting' | 'sending' | null

/**
 * 在线编辑从点「编辑」到出新的一版（ADR-0039），聊天里的文件和「文件」页共用：
 * 点「完成」先等最后几个字送到服务器，关掉编辑器，再隔一会儿问一次新的一版好了没有。
 * initially：一上来就开着编辑器（「文件」页点开就能改）
 */
export function useFileEditing(initially = false) {
  const [editing, setEditing] = useState(initially)
  const [finishing, setFinishing] = useState(false)
  /** 改完了在等新的一版：from 是改之前的，slow 是等了很久（多半还有别人开着） */
  const [waiting, setWaiting] = useState<{ from: number; slow: boolean } | null>(null)
  const [offline, setOffline] = useState<OfflineState>(null)
  const editor = useRef<FileEditorHandle>(null)
  const dirty = useRef({ now: false, ever: false })

  const isWaiting = waiting !== null
  useEffect(() => {
    if (!isWaiting) return
    const timer = window.setTimeout(() => setWaiting((w) => w && { ...w, slow: true }), 40_000)
    return () => window.clearTimeout(timer)
  }, [isWaiting])

  /** 不等了：新的一版来了，或者换了别的文件 */
  const settled = useCallback(() => setWaiting(null), [])

  return {
    editing,
    finishing,
    waiting,
    editor,
    offline,
    onOffline: (state: OfflineState) => {
      setOffline(state)
      // 改动从现在起由断网那一套管：没有「还没送到」，重新打开以后也从没改过算起
      dirty.current = { now: false, ever: false }
    },
    /** 等的时候隔多久问一次版本 */
    pollMs: waiting ? (waiting.slow ? 10_000 : 2000) : (false as const),
    onDirty: (now: boolean) => {
      dirty.current = { now, ever: dirty.current.ever || now }
    },
    start: () => {
      dirty.current = { now: false, ever: false }
      setOffline(null)
      setWaiting(null)
      setEditing(true)
    },
    /** 不改了，也没有要存的：直接关掉编辑器 */
    stop: () => setEditing(false),
    /** 关掉编辑器；latest 是现在最新的版本号。leaving 是整个页面跟着关，不用再等新的一版。返回有没有改过 */
    finish: async (latest: number, leaving = false): Promise<boolean> => {
      setFinishing(true)
      // 断网了：改动已经存在这台设备上，直接关，不用等新的一版
      if (await editor.current?.finish()) {
        if (!leaving) {
          setFinishing(false)
          setEditing(false)
        }
        return false
      }
      await new Promise((done) => window.setTimeout(done, 300))
      for (let i = 0; i < 25 && dirty.current.now; i++) await new Promise((done) => window.setTimeout(done, 200))
      if (leaving) return dirty.current.ever
      setFinishing(false)
      setEditing(false)
      if (dirty.current.ever) setWaiting({ from: latest, slow: false })
      return dirty.current.ever
    },
    settled,
    /** 打开以后改过没有。正在打的那一格先算打完，不然还不知道改了 */
    changed: async () => {
      await editor.current?.finish()
      await new Promise((done) => window.setTimeout(done, 300))
      return dirty.current.ever
    },
  }
}
