import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { addFavorite, addToCompanyPack, refreshStickers } from '../api/stickers'
import { prepareSticker } from './stickerImage'

/** 加到哪里：我的收藏，或者一个公司包的 id */
export type UploadTarget = 'favorites' | string

/** 一张还在上传、或者没传上的贴纸：在面板的格子里显示成预览加转圈，失败了显示重试 */
export interface PendingSticker {
  key: string
  target: UploadTarget
  /** 本地预览地址（传完就释放） */
  preview: string
  status: 'uploading' | 'failed'
  /** 失败的原因：StickerFileError、ApiError 或别的 */
  error?: unknown
  file: Blob
}

let next = 0

/**
 * 一次选很多张图加贴纸（ADR-0032）：一张一张传（顺序不乱、不会一下撞上每小时的上限），每张单独成功或失败，
 * 失败的留在格子里可以重试或去掉。面板关了也接着传。
 * 收藏是新加的在最前面，所以倒着传，传完还是选的顺序；公司包加在最后面，按选的顺序传。
 */
export const useStickerUploads = create<{
  pending: PendingSticker[]
  add: (client: QueryClient, target: UploadTarget, files: Blob[]) => void
  retry: (client: QueryClient, key: string) => void
  dismiss: (key: string) => void
}>()((set, get) => {
  let running = false

  const update = (key: string, change: Partial<PendingSticker>) =>
    set({ pending: get().pending.map((p) => (p.key === key ? { ...p, ...change } : p)) })

  const remove = (key: string) => {
    const item = get().pending.find((p) => p.key === key)
    if (item) URL.revokeObjectURL(item.preview)
    set({ pending: get().pending.filter((p) => p.key !== key) })
  }

  async function pump(client: QueryClient) {
    if (running) return
    running = true
    try {
      for (;;) {
        const item = get().pending.find((p) => p.status === 'uploading')
        if (!item) break
        try {
          const image = await prepareSticker(item.file)
          await (item.target === 'favorites' ? addFavorite(image) : addToCompanyPack(item.target, image))
          // 先拉新的再去掉占位，格子不会闪一下空的
          await refreshStickers(client)
          remove(item.key)
        } catch (error) {
          update(item.key, { status: 'failed', error })
        }
      }
    } finally {
      running = false
    }
  }

  return {
    pending: [],
    add: (client, target, files) => {
      const ordered = target === 'favorites' ? [...files].reverse() : files
      const items = ordered.map((file): PendingSticker => ({
        key: `upload-${++next}`,
        target,
        preview: URL.createObjectURL(file),
        status: 'uploading',
        file,
      }))
      set({ pending: [...get().pending, ...items] })
      void pump(client)
    },
    retry: (client, key) => {
      update(key, { status: 'uploading', error: undefined })
      void pump(client)
    },
    dismiss: remove,
  }
})
