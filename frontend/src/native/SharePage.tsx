// 别的 App 分享进来（安卓 App 里点「分享 → 用 Chat 发送」）：选一个聊天或频道，带着文字和文件进去，自己点发送
import { useQueries } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { api } from '../api/client'
import { conversationPath, conversationsKey, useConversationList } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Conversation } from '../api/types'
import { addFiles } from '../chat/attachmentDrafts'
import { canCreateChannel } from '../chat/listRules'
import { conversationAvatar, conversationTitle, othersIn, usePeopleMap } from '../chat/names'
import { textDrafts } from '../chat/textDrafts'
import { Avatar } from '../ui/Avatar'
import { ErrorNotice } from '../ui/ErrorNotice'
import { HashIcon, LockIcon } from '../ui/icons'
import { native } from './bridge'
import { clearShared, loadShared, type Shared } from './sharedItems'

export function SharePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useMe().data
  const [shared, setShared] = useState<Shared | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let live = true
    loadShared()
      .then((s) => live && setShared(s))
      .catch((e: unknown) => live && setError(e))
    return () => {
      live = false
    }
  }, [])

  // 我的聊天加上所有团队的频道（和侧栏用同一份缓存），最近有消息的在前
  const members = usePeopleMap(null)
  const myChats = useConversationList(null).data ?? []
  const teams = useTeams().data ?? []
  const teamLists = useQueries({
    queries: teams.map((team) => ({
      queryKey: conversationsKey(team.id),
      queryFn: () => api<Conversation[]>(`/api/teams/${team.id}/conversations`),
    })),
  })
  const teamName = new Map(teams.map((team) => [team.id, team.name]))
  const teamById = new Map(teams.map((team) => [team.id, team]))

  if (error) return <ErrorNotice error={error} />
  if (!shared || !me) return null
  const nothing = !shared.text && shared.files.length === 0
  if (nothing && shared.tooLarge.length === 0 && shared.failed.length === 0) return <Navigate to="/chat" replace />

  const words = query.trim().toLocaleLowerCase()
  const rows = [...myChats, ...teamLists.flatMap((q) => q.data ?? [])]
    // 公告模式的频道只有负责人能发：我不是负责人就不列出来（选了也发不出去）
    .filter((c) => {
      if (c.type !== 'channel' || c.postPolicy !== 'leaders') return true
      const team = c.teamId ? teamById.get(c.teamId) : undefined
      return !!team && canCreateChannel(team, me.role)
    })
    .map((c) => ({ conversation: c, title: conversationTitle(c, members, me.id, t) }))
    .filter((row) => !words || row.title.toLocaleLowerCase().includes(words))
    .sort((a, b) => (b.conversation.lastMessageAt ?? '').localeCompare(a.conversation.lastMessageAt ?? ''))

  const pick = (c: Conversation) => {
    if (shared.text) {
      const before = textDrafts.get(c.id)
      textDrafts.set(c.id, before ? `${before}\n${shared.text}` : shared.text)
    }
    if (shared.files.length > 0) addFiles(c.id, shared.files)
    clearShared()
    // 文件已经读进页面了：外壳可以删缓存
    void native?.finishShare?.().catch(() => undefined)
    navigate(conversationPath(c), { replace: true })
  }

  return (
    <div className="page share-page">
      {shared.tooLarge.length > 0 && (
        <p className="notice notice-warn" role="status">
          {t('share.tooLarge', { count: shared.tooLarge.length })}
        </p>
      )}
      {shared.failed.length > 0 && (
        <p className="notice notice-error" role="status">
          {t('share.failed', { count: shared.failed.length, names: shared.failed.join(t('chat.nameSeparator')) })}
        </p>
      )}
      {shared.ignored > 0 && (
        <p className="notice notice-warn" role="status">
          {t('share.ignored', { count: shared.ignored })}
        </p>
      )}
      {nothing ? null : (
        <>
          <div className="share-preview" aria-label={t('share.preview')}>
            {shared.text && <p className="share-text">{shared.text}</p>}
            {shared.files.length > 0 && (
              <ul className="share-files">
                {shared.files.map((file, i) => (
                  <li key={i}>{file.name}</li>
                ))}
              </ul>
            )}
          </div>
          <input
            type="search"
            className="input share-search"
            placeholder={t('share.search')}
            aria-label={t('share.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <ul className="share-list">
            {rows.map(({ conversation: c, title }) => (
              <li key={c.id}>
                <button type="button" className="share-row" onClick={() => pick(c)}>
                  <span className="convo-icon" aria-hidden="true">
                    {c.type === 'channel' ? (
                      c.isPrivate ? <LockIcon /> : <HashIcon />
                    ) : (
                      <Avatar name={title} seed={othersIn(c, me.id)[0] ?? c.id} size={28} src={conversationAvatar(c, members, me.id)} />
                    )}
                  </span>
                  <span className="share-row-name name-clip">{title}</span>
                  {c.teamId && <span className="share-row-team name-clip">{teamName.get(c.teamId)}</span>}
                </button>
              </li>
            ))}
          </ul>
          {rows.length === 0 && <p className="field-hint">{t('share.noMatch')}</p>}
        </>
      )}
    </div>
  )
}
