import type { Conversation, LastMessage, Message } from '../api/types'
import { formatClock } from './voice'

/** 和服务器（ConversationDtos.LastMessage）一样：文字最多留 80 个字 */
const MAX = 80

/** 一条消息在会话列表里的那句预览；和服务器算法一样，推送来的新消息直接换上，不用重新拉列表 */
export function previewOf(message: Message): LastMessage {
  const base = { seq: message.seq, senderId: message.senderId }
  if (message.deletedAt) return { ...base, kind: 'deleted', text: '' }
  if (message.systemEvent?.type === 'meeting_scheduled') return { ...base, kind: 'meeting', text: message.systemEvent.meeting.title }
  if (message.systemEvent?.type === 'file_updated') return { ...base, kind: 'file', text: message.systemEvent.file.name }
  if (message.systemEvent) return { ...base, kind: 'system', text: '' }
  if (message.call) return { ...base, kind: 'call', text: '' }
  if (message.sticker) return { ...base, kind: 'sticker', text: message.sticker.emoji ?? '' }
  // 夹在文字里的图片在正文里是一个占位符（U+FFFC），预览里当空格
  const text = message.body.replace(/￼/g, ' ').trim().replace(/\s+/g, ' ')
  // 圆形视频消息：写「[视频消息] 0:12」
  const first = message.attachments[0]
  if (!text && first?.round) return { ...base, kind: 'round', text: first.videoMs ? formatClock(first.videoMs) : '' }
  if (!text) return { ...base, kind: 'file', text: first?.fileName ?? '' }
  const chars = [...text]
  return { ...base, kind: 'text', text: chars.length > MAX ? chars.slice(0, MAX).join('') + '…' : text }
}

/**
 * 新消息到了：比现在的预览新才换（推送、发送的回答可能晚到），预览和时间一起换，不然会话会按旧时间排到下面去。
 * 私聊和小群顺便清掉拖出来的「最近」位置，手动排过也跳到最上面（和服务器一样，频道不动）
 */
export function withNewMessage(c: Conversation, message: Message): Conversation {
  if (c.lastMessage && c.lastMessage.seq > message.seq) return c
  const jump = c.teamId === null && c.recentPosition != null
  return { ...c, lastMessage: previewOf(message), lastMessageAt: message.createdAt, ...(jump ? { recentPosition: null } : {}) }
}

/** 消息改了（编辑、撤回、表情）：正好是预览的那条才跟着变 */
export function withChangedMessage(c: Conversation, message: Message): Conversation {
  if (!c.lastMessage || c.lastMessage.seq !== message.seq) return c
  return { ...c, lastMessage: previewOf(message) }
}
