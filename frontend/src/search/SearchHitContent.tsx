import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useConversations } from '../api/conversations'
import type { SearchHit } from '../api/types'
import { avatarOf, conversationTitle, displayName, useMemberMap } from '../chat/names'
import { formatDateTime } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { FileIcon } from '../ui/icons'
import { highlight, snippet } from './highlight'

/** 一条搜索结果里面的内容：头像、谁在哪儿什么时候发的、高亮的片段或文件名。搜索页和顶部搜索框的下拉共用 */
export function SearchHitContent({ hit, q, teamId }: { hit: SearchHit; q: string; teamId: string }) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const members = useMemberMap(teamId)
  const conversation = useConversations(teamId).data?.find((c) => c.id === hit.conversationId)
  const sender = displayName(members, hit.senderId, t)
  const where = conversation
    ? `${conversation.type === 'channel' ? '#' : ''}${conversationTitle(conversation, members, me.id, t)}`
    : ''
  return (
    <>
      <Avatar name={sender} seed={hit.senderId} size={32} src={avatarOf(members, hit.senderId)} />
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
        {hit.body && <span className="search-result-body">{highlight(snippet(hit.body, q), q)}</span>}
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
