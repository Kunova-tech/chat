import type { DragEvent } from 'react'
import type { Attachment } from '../api/types'
import { fileUrl } from '../api/files'

// 从消息里把图片、视频拖到输入框：浏览器自己拖的是屏幕上那张图（视频是封面、照片是缩略图），放下就变成一张图片。
// 开始拖时记下是哪个附件，放下时换成原文件（原视频、原图），和从电脑里拖进来的文件一样处理
export const ATTACHMENT_DRAG = 'application/x-chat-attachment'

interface Dragged {
  id: string
  fileName: string
  mimeType: string
}

export function startAttachmentDrag(e: DragEvent, a: Attachment) {
  const dragged: Dragged = { id: a.id, fileName: a.fileName, mimeType: a.mimeType }
  e.dataTransfer.setData(ATTACHMENT_DRAG, JSON.stringify(dragged))
  e.dataTransfer.effectAllowed = 'copy'
}

/** 拖的是不是消息里的附件（dragover 时只看得到类型，看不到内容） */
export const isAttachmentDrag = (types: readonly string[]) => types.includes(ATTACHMENT_DRAG)

/** 放下时：拖的是消息里的附件就下载原文件；不是就返回 null */
export async function droppedAttachment(data: DataTransfer): Promise<File | null> {
  const raw = data.getData(ATTACHMENT_DRAG)
  if (!raw) return null
  const a = JSON.parse(raw) as Dragged
  const res = await fetch(fileUrl(a.id), { credentials: 'same-origin' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  // 类型按消息里记的（video/mp4 这些），决定它在输入框里是视频卡片还是图片
  return new File([blob], a.fileName, { type: a.mimeType || blob.type })
}
