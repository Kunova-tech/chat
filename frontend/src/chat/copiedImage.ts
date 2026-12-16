import { create } from 'zustand'
import type { Attachment } from '../api/types'

// 聊天里「复制图片」复制的那张，记在页面里。
// 安卓的输入框长按时，剪贴板里只有图片就不给「粘贴」（浏览器和 App 都这样），手机上就靠它在输入框上方给一条「粘贴图片」。
// 复制了字、粘贴过、点了 × 或者过了两分钟就不再给。

/** 复制后多久内还给「粘贴图片」 */
export const COPIED_IMAGE_TTL = 2 * 60_000

export type CopiedImage = Pick<Attachment, 'id' | 'fileName' | 'mimeType' | 'thumbnail'> & {
  /** 什么时候复制的（Date.now()） */
  at: number
}

interface CopiedImageState {
  image: CopiedImage | null
  remember: (a: Pick<Attachment, 'id' | 'fileName' | 'mimeType' | 'thumbnail'>) => void
  clear: () => void
}

export const useCopiedImage = create<CopiedImageState>((set) => ({
  image: null,
  remember: (a) => set({ image: { id: a.id, fileName: a.fileName, mimeType: a.mimeType, thumbnail: a.thumbnail, at: Date.now() } }),
  clear: () => set({ image: null }),
}))
