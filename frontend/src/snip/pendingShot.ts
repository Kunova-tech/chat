import { create } from 'zustand'

/**
 * 桌面版框选截图后点了「发到聊天」：图先放在这里，等打开着的会话的输入框拿走。
 * annotated：外壳的框选窗口里已经标注好了，直接放进附件；旧外壳交来的是没标注的，在截图编辑器里打开。
 * 太久没被拿走（比如一直没打开会话）就作废，免得过了很久突然弹出来；图也已经在剪贴板里了
 */
const MAX_AGE_MS = 60_000

interface Shot {
  file: File
  annotated: boolean
}

interface State {
  shot: (Shot & { at: number }) | null
  put: (file: File, annotated?: boolean) => void
  take: () => Shot | null
}

export const usePendingShot = create<State>()((set, get) => ({
  shot: null,
  put: (file, annotated = false) => set({ shot: { file, annotated, at: Date.now() } }),
  take: () => {
    const shot = get().shot
    set({ shot: null })
    return shot && Date.now() - shot.at <= MAX_AGE_MS ? { file: shot.file, annotated: shot.annotated } : null
  },
}))
