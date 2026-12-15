import { useTranslation } from 'react-i18next'
import type { Conversation } from '../api/types'
import { EmojiText } from './EmojiImg'
import type { MemberMap } from './names'

/**
 * 会话列表里名字下面那一句（像微信、Telegram）：最后一条消息的开头。
 * 小群里前面带上谁说的（「林晓：」），自己发的带「你：」；文件、贴纸、通话、撤回各写一句话
 */
export function ConvoPreview({ conversation: c, members, meId }: { conversation: Conversation; members: MemberMap; meId: string }) {
  const { t } = useTranslation()
  const last = c.lastMessage
  if (!last) return null
  const text =
    last.kind === 'text'
      ? last.text
      : last.kind === 'file'
        ? t('chat.preview.file', { name: last.text })
        : last.kind === 'sticker'
          ? t('chat.preview.sticker', { emoji: last.text })
          : last.kind === 'round'
            ? t('chat.preview.round', { time: last.text }).trim()
          : last.kind === 'meeting'
            ? t('chat.preview.meeting', { title: last.text })
            : t(`chat.preview.${last.kind}`)
  const who =
    // 「我的笔记」里都是自己发的，不用每条都写「你：」
    last.kind === 'system' || last.kind === 'call' || c.type === 'self'
      ? ''
      : last.senderId === meId
        ? t('chat.preview.me')
        : c.type === 'dm'
          ? ''
          : (members.get(last.senderId)?.displayName ?? '')
  return (
    <span className="convo-preview">
      {who && <span className="convo-preview-who">{t('chat.preview.who', { name: who })}</span>}
      <EmojiText text={text} />
    </span>
  )
}
