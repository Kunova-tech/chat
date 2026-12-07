// 通话记录卡片上的字（CallRecordCard 用，单独放这个文件好让组件文件只导出组件）
import type { TFunction } from 'i18next'
import type { CallInfo, Conversation } from '../api/types'

/** 时长：不到 1 分钟单说，其余按整分钟往下取 */
function durationText(seconds: number, t: TFunction): string {
  return seconds < 60 ? t('calls.underMinute') : t('calls.minutes', { count: Math.floor(seconds / 60) })
}

/** 这条记录对我来说是不是「没接到」（卡片标红） */
export function isMissedForMe(call: CallInfo, meId: string): boolean {
  return call.kind !== 'meeting' && !call.answered && call.callerId !== meId
}

/**
 * 按看的人显示（spec「审阅后补充的决定」3）：
 * 接通过 → 「语音通话 · 12 分钟」；没接通 → 被叫「未接来电」、主叫「未接通」，私聊里对方拒绝时主叫看「对方已拒绝」；
 * 频道会议 → 「会议 · 45 分钟 · 5 人参加」。conversationType 不给时按私聊算
 */
export function recordText(call: CallInfo, meId: string, t: TFunction, conversationType: Conversation['type'] = 'dm'): string {
  const duration = durationText(call.durationSeconds, t)
  if (call.kind === 'meeting') return t('calls.meetingRecord', { duration, count: call.participantCount })
  if (call.answered) return `${call.kind === 'video' ? t('calls.videoCall') : t('calls.voiceCall')} · ${duration}`
  if (call.callerId !== meId) return t('calls.missed')
  return conversationType === 'dm' && call.endReason === 'declined' ? t('calls.declined') : t('calls.noAnswer')
}
