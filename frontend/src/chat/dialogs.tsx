import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { post } from '../api/client'
import { upsertConversation, useCreateChannel, useJoinableChannels, useJoinChannel, useOpenDirect } from '../api/conversations'
import { useMembers } from '../api/teams'
import type { Conversation, Team } from '../api/types'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fieldError } from '../lib/errors'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { CheckIcon, HashIcon, LockIcon } from '../ui/icons'

interface DialogProps {
  team: Team
  open: boolean
  onClose: () => void
}

export function NewChannelDialog({ team, open, onClose }: DialogProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const create = useCreateChannel(team.id)
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [isPrivate, setPrivate] = useState(false)

  const close = () => {
    create.reset()
    setName('')
    setTopic('')
    setPrivate(false)
    onClose()
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    create.mutate(
      { name: name.trim(), topic: topic.trim() || undefined, isPrivate },
      {
        onSuccess: (c) => {
          close()
          navigate(`/t/${team.id}/c/${c.id}`)
        },
      },
    )
  }

  const nameTaken = (create.error as { code?: string } | null)?.code === 'channel_name_taken'

  return (
    <Dialog open={open} title={t('chat.newChannelTitle')} onClose={close}>
      <form onSubmit={submit} noValidate>
        <p className="dialog-text">{t('chat.newChannelLead')}</p>
        <TextField
          label={t('chat.channelName')}
          placeholder={t('chat.channelNamePlaceholder')}
          value={name}
          maxLength={80}
          required
          autoFocus
          onChange={(e) => setName(e.target.value)}
          error={nameTaken ? t('errors.channel_name_taken') : fieldError(create.error, 'name', t)}
        />
        <TextField
          label={t('chat.channelTopic')}
          hint={t('chat.optional')}
          value={topic}
          maxLength={250}
          onChange={(e) => setTopic(e.target.value)}
        />
        <fieldset className="choice">
          <legend className="field-label">{t('chat.visibility')}</legend>
          <div className="role-options">
            <label className="role-option">
              <input type="radio" name="visibility" checked={!isPrivate} onChange={() => setPrivate(false)} />
              <span className="role-option-name">
                <HashIcon width={15} height={15} /> {t('chat.public')}
              </span>
              <span className="role-option-hint">{t('chat.publicHint')}</span>
            </label>
            <label className="role-option">
              <input type="radio" name="visibility" checked={isPrivate} onChange={() => setPrivate(true)} />
              <span className="role-option-name">
                <LockIcon width={15} height={15} /> {t('chat.private')}
              </span>
              <span className="role-option-hint">{t('chat.privateHint')}</span>
            </label>
          </div>
        </fieldset>
        {!nameTaken && create.error ? <ErrorNotice error={create.error} /> : null}
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" busy={create.isPending} disabled={!name.trim()}>
            {t('chat.createChannel')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function BrowseChannelsDialog({ team, open, onClose }: DialogProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const channels = useJoinableChannels(team.id, open)
  const join = useJoinChannel(team.id)

  return (
    <Dialog
      open={open}
      title={t('chat.browseTitle')}
      onClose={onClose}
      actions={
        <Button variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {channels.data?.length === 0 && <p className="dialog-text">{t('chat.browseEmpty')}</p>}
      <ul className="pick-list">
        {channels.data?.map((c) => (
          <li key={c.id} className="pick-row">
            <span className="pick-icon">
              <HashIcon />
            </span>
            <span className="pick-text">
              <span className="pick-name">{c.name}</span>
              <span className="pick-meta">
                {c.topic ? `${c.topic}，` : ''}
                {t('teams.memberCount', { count: c.memberIds.length })}
              </span>
            </span>
            <Button
              size="small"
              variant="quiet"
              busy={join.isPending && join.variables === c.id}
              onClick={() =>
                join.mutate(c.id, {
                  onSuccess: () => {
                    onClose()
                    navigate(`/t/${team.id}/c/${c.id}`)
                  },
                })
              }
            >
              {t('chat.join')}
            </Button>
          </li>
        ))}
      </ul>
      <ErrorNotice error={channels.error ?? join.error} />
    </Dialog>
  )
}

type PeopleMode = { kind: 'direct' } | { kind: 'add'; conversation: Conversation }

/** 选人：开私聊 / 小群，或者把人加进会话 */
export function PeopleDialog({ team, open, onClose, mode }: DialogProps & { mode: PeopleMode }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const me = useMe().data
  const members = useMembers(team.id)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const openDirect = useOpenDirect(team.id)
  const addMembers = useMutation({
    mutationFn: (userIds: string[]) =>
      post<Conversation>(`/api/conversations/${mode.kind === 'add' ? mode.conversation.id : ''}/members`, { userIds }),
    onSuccess: (c) => upsertConversation(client, c),
  })
  const action = mode.kind === 'direct' ? openDirect : addMembers
  const max = mode.kind === 'direct' ? 8 : 50
  const existing = new Set(mode.kind === 'add' ? mode.conversation.memberIds : [])

  const candidates = (members.data ?? []).filter(
    (m) =>
      m.userId !== me?.id &&
      !existing.has(m.userId) &&
      m.displayName.toLowerCase().includes(query.trim().toLowerCase()),
  )

  const close = () => {
    setQuery('')
    setPicked([])
    openDirect.reset()
    addMembers.reset()
    onClose()
  }

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= max ? p : [...p, id]))

  const submit = () =>
    action.mutate(picked, {
      onSuccess: (c) => {
        close()
        navigate(`/t/${team.id}/c/${c.id}`)
      },
    })

  const submitLabel =
    mode.kind === 'add'
      ? t('chat.addPeopleSubmit', { count: picked.length })
      : picked.length > 1
        ? t('chat.startGroup', { count: picked.length + 1 })
        : t('chat.startDirect')

  return (
    <Dialog
      open={open}
      title={mode.kind === 'direct' ? t('chat.newDirectTitle') : t('chat.addPeopleTitle')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button onClick={submit} disabled={picked.length === 0} busy={action.isPending}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{mode.kind === 'direct' ? t('chat.newDirectLead') : t('chat.addPeopleLead')}</p>
      <TextField
        label={t('chat.searchPeople')}
        type="search"
        value={query}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
      />
      {candidates.length === 0 && members.isSuccess && <p className="dialog-text">{t('chat.noPeople')}</p>}
      <ul className="pick-list" aria-label={t('chat.searchPeople')}>
        {candidates.map((m) => {
          const selected = picked.includes(m.userId)
          return (
            <li key={m.userId}>
              <button
                type="button"
                className={`pick-row pick-person${selected ? ' is-picked' : ''}`}
                aria-pressed={selected}
                onClick={() => toggle(m.userId)}
              >
                <Avatar name={m.displayName} seed={m.userId} size={32} src={m.avatarUrl} />
                <span className="pick-text">
                  <span className="pick-name name-clip" title={m.displayName}>
                    {m.displayName}
                  </span>
                  <span className="pick-meta">{t(`teams.role.${m.role}`)}</span>
                </span>
                <span className="pick-check" aria-hidden="true">
                  {selected && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorNotice error={action.error} />
    </Dialog>
  )
}
