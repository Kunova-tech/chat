import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { pinConversation, upsertConversation, useConversations, useLeaveConversation, usePresence } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { FullPageLoading } from '../app/FullPageLoading'
import { useCurrentTeam } from '../teams/useCurrentTeam'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowLeftIcon, DoorIcon, HashIcon, LockIcon, PinIcon, UserPlusIcon } from '../ui/icons'
import { rememberOpened } from './lastOpened'
import { Composer } from './Composer'
import { PeopleDialog } from './dialogs'
import { MessageList } from './MessageList'
import { conversationTitle, othersIn, useMemberMap } from './names'
import { ThreadPanel } from './ThreadPanel'
import { MOBILE, useMediaQuery } from './useMediaQuery'

export function ConversationPage() {
  const { t } = useTranslation()
  const team = useCurrentTeam()!
  const { conversationId } = useParams()
  const conversations = useConversations(team.id)
  const conversation = conversations.data?.find((c) => c.id === conversationId)

  if (conversations.isPending) return <FullPageLoading />
  if (!conversation) {
    return (
      <div className="page page-narrow page-centered">
        <h1 className="page-title">{t('chat.notFoundTitle')}</h1>
        <p className="page-lead">{t('chat.notFoundBody')}</p>
        <Link to={`/t/${team.id}`} className="btn btn-quiet">
          {t('common.back')}
        </Link>
      </div>
    )
  }
  return <Conversation key={conversation.id} team={team} conversation={conversation} />
}

function Conversation({ team, conversation: c }: { team: Team; conversation: Conversation }) {
  const { t } = useTranslation()
  const me = useMe().data!
  const members = useMemberMap(team.id)
  const presence = usePresence(team.id).data
  const title = conversationTitle(c, members, me.id, t)
  const others = othersIn(c, me.id)
  const online = c.type === 'dm' && others[0] !== undefined && presence?.has(others[0])
  const [params, setParams] = useSearchParams()
  const threadId = params.get('thread')
  const mobile = useMediaQuery(MOBILE)
  const openThread = useCallback((rootId: string) => setParams({ thread: rootId }), [setParams])
  const closeThread = useCallback(() => setParams({}), [setParams])

  useEffect(() => rememberOpened(team.id, c.id), [team.id, c.id])

  useEffect(() => {
    const previous = document.title
    document.title = `${c.type === 'channel' ? '#' : ''}${title} · ${team.name}`
    return () => {
      document.title = previous
    }
  }, [c.type, title, team.name])

  const thread = threadId ? (
    <ThreadPanel key={threadId} conversation={c} rootId={threadId} members={members} title={title} onClose={closeThread} />
  ) : null

  // 手机上回复串占满屏幕
  if (thread && mobile) return <div className="convo-split">{thread}</div>

  return (
    <div className="convo-split">
      <div className="convo">
        <header className="convo-head">
          <Link to={`/t/${team.id}`} className="icon-button icon-button-small convo-back" aria-label={t('common.back')}>
            <ArrowLeftIcon />
          </Link>
          <span className="convo-head-icon" aria-hidden="true">
            {c.type === 'channel' ? (
              c.isPrivate ? (
                <LockIcon />
              ) : (
                <HashIcon />
              )
            ) : (
              <Avatar name={title} seed={others[0] ?? c.id} size={28} />
            )}
          </span>
          <div className="convo-head-text">
            <h1 className="convo-title">{title}</h1>
            <p className="convo-sub">
              {c.type === 'dm'
                ? online
                  ? t('chat.online')
                  : t('chat.offline')
                : [c.topic, t('teams.memberCount', { count: c.memberIds.length })].filter(Boolean).join('，')}
            </p>
          </div>
          <ConversationActions team={team} conversation={c} title={title} />
        </header>
        <MessageList team={team} conversation={c} title={title} onOpenThread={openThread} />
        <Composer
          conversation={c}
          members={members}
          autoFocus={!thread}
          placeholder={t(c.type === 'channel' ? 'chat.placeholderChannel' : 'chat.placeholderDirect', { name: title })}
        />
      </div>
      {thread}
    </div>
  )
}

function ConversationActions({ team, conversation: c, title }: { team: Team; conversation: Conversation; title: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const leave = useLeaveConversation(team.id)
  const [dialog, setDialog] = useState<'add' | 'leave' | null>(null)
  const canAdd = c.type === 'group' || (c.type === 'channel' && !c.isDefault)
  const canLeave = c.type === 'group' || (c.type === 'channel' && !c.isDefault)
  const [pinning, setPinning] = useState(false)
  const togglePin = async () => {
    setPinning(true)
    try {
      upsertConversation(client, await pinConversation(c.id, !c.pinned))
    } finally {
      setPinning(false)
    }
  }

  return (
    <div className="convo-actions">
      <button
        type="button"
        className={`icon-button${c.pinned ? ' is-on' : ''}`}
        title={c.pinned ? t('chat.unpin') : t('chat.pin')}
        aria-label={c.pinned ? t('chat.unpin') : t('chat.pin')}
        aria-pressed={c.pinned}
        disabled={pinning}
        onClick={() => void togglePin().catch(() => undefined)}
      >
        <PinIcon />
      </button>
      {canAdd && (
        <button
          type="button"
          className="icon-button"
          title={t('chat.addPeople')}
          aria-label={t('chat.addPeople')}
          onClick={() => setDialog('add')}
        >
          <UserPlusIcon />
        </button>
      )}
      {canLeave && (
        <button
          type="button"
          className="icon-button"
          title={t('chat.leave')}
          aria-label={t('chat.leave')}
          onClick={() => setDialog('leave')}
        >
          <DoorIcon />
        </button>
      )}
      <PeopleDialog team={team} mode={{ kind: 'add', conversation: c }} open={dialog === 'add'} onClose={() => setDialog(null)} />
      <Dialog
        open={dialog === 'leave'}
        title={t('chat.leaveTitle', { name: title })}
        onClose={() => setDialog(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setDialog(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={leave.isPending}
              onClick={() =>
                leave.mutate(c.id, {
                  onSuccess: () => {
                    setDialog(null)
                    void client.invalidateQueries({
                      queryKey: ['teams', team.id, 'channels'],
                    })
                    navigate(`/t/${team.id}`, { replace: true })
                  },
                })
              }
            >
              {t('chat.leaveConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{c.isPrivate || c.type === 'group' ? t('chat.leavePrivateBody') : t('chat.leaveBody')}</p>
        <ErrorNotice error={leave.error} />
      </Dialog>
    </div>
  )
}
