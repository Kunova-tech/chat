import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useConversationList } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { SearchHit } from '../api/types'
import { avatarOf, conversationTitle, displayName, usePeopleMap } from '../chat/names'
import { formatDateTime } from '../lib/format'
import { PersonAvatar } from '../chat/PersonAvatar'
import { FileIcon } from '../ui/icons'
import { EmojiText } from '../chat/EmojiImg'
import { plainText } from '../chat/inlineImages'
import { highlight, snippet } from './highlight'

/**
 * 一条搜索结果里面的内容：头像、谁在哪儿什么时候发的、高亮的片段或文件名。搜索页和顶部搜索框的下拉共用。
 * compact（下拉里，2026-12 改版草图）：第一行「谁 + 高亮的片段（或文件名）」，第二行「在哪 · 什么时候」
 */
export function SearchHitContent({ hit, q, compact = false }: { hit: SearchHit; q: string; compact?: boolean }) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  // 频道里的按团队成员显示名字，聊天里的按聊天的人
  const members = usePeopleMap(hit.teamId)
  const conversation = useConversationList(hit.teamId).data?.find((c) => c.id === hit.conversationId)
  const teamName = useTeams().data?.find((team) => team.id === hit.teamId)?.name
  const sender = displayName(members, hit.senderId, t)
  // 每个团队都有「综合」：频道的结果带上团队名，分得清是哪个团队的
  const channel = conversation
    ? `${conversation.type === 'channel' ? '#' : ''}${conversationTitle(conversation, members, me.id, t)}`
    : ''
  const where = channel && teamName ? `${teamName} · ${channel}` : channel
  const body = hit.body && highlight(snippet(plainText(hit.body), q), q).map((p, i) => (typeof p === 'string' ? <EmojiText key={i} text={p} /> : p))
  if (compact) {
    return (
      <>
        <PersonAvatar name={sender} userId={hit.senderId} size={30} src={avatarOf(members, hit.senderId)} />
        <span className="search-result-main">
          <span className="search-result-line">
            {hit.fileName ? (
              <span className="search-result-filename name-clip">{highlight(hit.fileName, q)}</span>
            ) : (
              <>
                <span className="search-result-sender">{sender}</span>
                <span className="search-result-snippet name-clip">{body}</span>
              </>
            )}
          </span>
          <span className="search-result-sub name-clip">
            {[hit.fileName ? sender : '', where, formatDateTime(hit.createdAt, i18n.language)].filter(Boolean).join(' · ')}
          </span>
        </span>
      </>
    )
  }
  return (
    <>
      <PersonAvatar name={sender} userId={hit.senderId} size={32} src={avatarOf(members, hit.senderId)} />
      <span className="search-result-main">
        <span className="search-result-meta">
          <span className="search-result-sender name-clip" title={sender}>
            {sender}
          </span>
          {where && (
            <span className="search-result-where name-clip" title={where}>
              {where}
            </span>
          )}
          <time dateTime={hit.createdAt}>{formatDateTime(hit.createdAt, i18n.language)}</time>
        </span>
        {body && <span className="search-result-body">{body}</span>}
        {hit.fileName && (
          <span className="search-result-file">
            <FileIcon width={14} height={14} />
            <span>{highlight(hit.fileName, q)}</span>
          </span>
        )}
      </span>
    </>
  )
}
