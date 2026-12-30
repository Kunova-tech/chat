import { createContext } from 'react'
import type { Attachment } from '../api/types'
import { IMAGE_MARK } from './inlineImages'
import type { MemberMap } from './names'

/**
 * 当前会话里已经加载的所有图片和视频，按消息顺序（同一条消息里按附件顺序）。
 * 消息列表提供它，看大图时就能左右翻到别的消息里的图和视频；没有它（搜索结果、置顶卡片）时只翻同一条消息
 */
export const ImageGallery = createContext<Attachment[] | null>(null)

/**
 * 会话里的人和我是谁（看大图的顶栏写「谁发的」，自己发的才能删）：消息列表、会话的「媒体」页提供。
 * 没有（单独画的附件）时看大图只有下载
 */
export const ChatPeople = createContext<{ members: MemberMap; meId: string } | null>(null)

/** 视频附件（后端按文件头认出来的 video/*）；语音带时长，不算 */
export const isVideoAttachment = (a: Attachment) => !a.image && !a.durationMs && (a.mimeType ?? '').startsWith('video/')

/** 当成普通文件发的音乐、录音（mp3、m4a、wav、ogg）：能在文件卡片里直接放（AudioFile）。语音消息（有 durationMs）不算，它有自己的播放条 */
export const isAudioFile = (a: Attachment) => !a.image && !a.durationMs && !a.round && (a.mimeType ?? '').startsWith('audio/')
/** 看大图时能翻到的：图片和视频，像相册一样排在一起（圆形视频消息不算，它在消息里自己放） */
export const isMediaAttachment = (a: Attachment) => a.image || (isVideoAttachment(a) && !a.round)
/** 图片、视频的说明画在它们下面（像 WhatsApp）；字里记了图的位置（图文穿插）的照记的排，只有文件、语音的字还在上面 */
export const captionBelow = (body: string, attachments: Attachment[]) =>
  body !== '' && !body.includes(IMAGE_MARK) && attachments.some(isMediaAttachment)

/** 拖出多远（占宽度的比例）松手就算翻页 */
export const SWIPE_DISTANCE = 0.25
/** 快速一甩（像素 / 毫秒）也算翻页，哪怕距离不够 */
export const SWIPE_SPEED = 0.45
/** 甩的距离至少这么多像素，免得手抖算成翻页 */
const MIN_FLICK = 24

/**
 * 左右拖动松手后去哪：1 下一张，-1 上一张，0 回到原位。
 * dx 往左拖是负数；vx 是松手前的速度（像素 / 毫秒）。没有上一张 / 下一张时回到原位
 */
export function swipeTarget({ dx, vx, width, hasPrev, hasNext }: {
  dx: number
  vx: number
  width: number
  hasPrev: boolean
  hasNext: boolean
}): -1 | 0 | 1 {
  const far = Math.abs(dx) > width * SWIPE_DISTANCE
  // 甩的方向要和拖的方向一致：拖到一半又往回甩，算回到原位
  const flick = Math.abs(dx) > MIN_FLICK && Math.abs(vx) > SWIPE_SPEED && Math.sign(vx) === Math.sign(dx)
  if (!far && !flick) return 0
  if (dx < 0) return hasNext ? 1 : 0
  return hasPrev ? -1 : 0
}

/** 拖动时图片跟手走多远：往没有图的那边拖时有阻力，越拖越拉不动（到头了的感觉） */
export function dragOffset(dx: number, width: number, hasPrev: boolean, hasNext: boolean) {
  const blocked = (dx > 0 && !hasPrev) || (dx < 0 && !hasNext)
  if (!blocked) return dx
  const limit = width * 0.35
  return Math.sign(dx) * limit * (1 - 1 / (Math.abs(dx) / limit + 1))
}

/** 上下拖动松手后是否关闭看图 */
export function shouldDismiss(dy: number, vy: number) {
  return Math.abs(dy) > 100 || (Math.abs(dy) > MIN_FLICK && Math.abs(vy) > SWIPE_SPEED && Math.sign(vy) === Math.sign(dy))
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 4

/** 放大后能拖多远：图片边缘不离开屏幕。size 是没放大时图片的宽或高 */
export function clampPan(t: number, scale: number, size: number, view: number) {
  const max = Math.max(0, (size * scale - view) / 2)
  return Math.min(max, Math.max(-max, t))
}
