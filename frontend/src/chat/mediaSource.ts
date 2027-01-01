import { useContext } from 'react'
import { create } from 'zustand'
import type { Message } from '../api/types'
import { addFiles, useAttachmentDrafts } from './attachmentDrafts'
import { ChatPeople } from './imageGallery'
import { useMessageStore } from './messageStore'
import { useShownMessage } from './myReactions'
import { useReplyDraft } from './replyDraft'

/** 看大图时这张图、这个视频是哪条消息里的：转发、编辑后引用要用。message 是能找到时的整条消息 */
export interface MediaSource {
  conversationId: string
  messageId: string
  seq: number
  senderId: string
  createdAt: string
  message?: Message
}

/** 在已经拉到本机的消息里找带着这个附件的那条 */
export function messageWithAttachment(attachmentId: string): Message | undefined {
  for (const convo of Object.values(useMessageStore.getState().byConversation)) {
    const found = convo.messages.find((m) => m.attachments?.some((a) => a.id === attachmentId))
    if (found) return found
  }
  return undefined
}

export const sourceOfMessage = (m: Message): MediaSource => ({
  conversationId: m.conversationId, messageId: m.id, seq: m.seq, senderId: m.senderId, createdAt: m.createdAt, message: m,
})

/**
 * 输入框等着打开的「发图预览」（会话 id → 草稿的 key）：看大图里编辑好的图放进了输入框，
 * 输入框挂着时马上打开，没挂着（手机上在会话信息页里看的图）就等回到聊天时再打开
 */
export const useSendPreviewRequest = create<{
  byConversation: Record<string, string | undefined>
  request: (conversationId: string, key: string | undefined) => void
}>()((set) => ({
  byConversation: {},
  request: (conversationId, key) => set((s) => ({ byConversation: { ...s.byConversation, [conversationId]: key } })),
}))

/**
 * 编辑好的图放进那个会话的输入框，回复原来那条消息（知道是哪条时），再请输入框打开发图预览写说明。
 * 加不上（附件满了、太大）返回 false
 */
export function sendEditedImage(source: MediaSource, file: File): boolean {
  const before = new Set((useAttachmentDrafts.getState().byConversation[source.conversationId] ?? []).map((d) => d.key))
  if (addFiles(source.conversationId, [file]) !== null) return false
  const key = (useAttachmentDrafts.getState().byConversation[source.conversationId] ?? []).find((d) => !before.has(d.key))?.key
  if (source.message) useReplyDraft.getState().set(source.conversationId, source.message)
  useSendPreviewRequest.getState().request(source.conversationId, key)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: source.conversationId }))
  return true
}


/** 看大图时这条消息现在的样子（回应、撤回会变）；还没拉到本机时用打开时带来的那份 */
export function useLiveMessage(source?: MediaSource): Message | undefined {
  const live = useMessageStore((s) =>
    source ? s.byConversation[source.conversationId]?.messages.find((m) => m.id === source.messageId) : undefined,
  )
  // 刚点的表情先算上，不等服务器
  return useShownMessage(live ?? source?.message, useContext(ChatPeople)?.meId)
}

/** 把原图下载下来，交给编辑器（编辑别人发的图） */
export async function downloadForEdit(url: string, name: string, type: string | undefined): Promise<File> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(String(res.status))
  const blob = await res.blob()
  return new File([blob], name, { type: blob.type || type })
}

/**
 * 回复这张图（电脑上，像 WhatsApp 网页版）：关掉看图，输入框上面出现引用这条，光标放进输入框
 */
export function replyToMedia(source: MediaSource, message: Message) {
  useReplyDraft.getState().set(source.conversationId, message)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: source.conversationId }))
}
