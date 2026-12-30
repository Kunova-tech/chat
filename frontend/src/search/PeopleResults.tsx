import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useOpenChat } from '../api/chats'
import { conversationPath } from '../api/conversations'
import { useColleagues } from '../api/users'
import { PersonAvatar } from '../chat/PersonAvatar'
import { ErrorNotice } from '../ui/ErrorNotice'

/** 搜索页最多列几个同事：再多说明搜得太宽，换个更准的词 */
const LIMIT = 8

/** 搜索页上「同事」那一组：名字或邮箱对得上的在职同事，点了和他开私聊（已经有就打开原来那个）。没有对得上的就不显示 */
export function PeopleResults({ q }: { q: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const colleagues = useColleagues(q, q !== '', LIMIT)
  const openChat = useOpenChat()
  const people = colleagues.data && !colleagues.isPlaceholderData ? colleagues.data : []
  if (people.length === 0) return null

  return (
    <section className="search-people" aria-labelledby="search-people-title">
      <h2 id="search-people-title" className="search-group-title">
        {t('search.people')}
      </h2>
      <ErrorNotice error={openChat.error} />
      <ul className="search-results">
        {people.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              className="search-result search-person"
              title={t('search.openChat', { name: p.displayName })}
              disabled={openChat.isPending}
              onClick={() =>
                openChat.mutate([p.id], { onSuccess: (conversation) => navigate(conversationPath(conversation)) })
              }
            >
              <PersonAvatar name={p.displayName} userId={p.id} size={32} src={p.avatarUrl} />
              <span className="search-result-main">
                <span className="search-result-sender name-clip">{p.displayName}</span>
                <span className="search-result-meta name-clip">{p.email}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
