import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { post } from '../api/client'
import { upsertConversation, useCreateChannel } from '../api/conversations'
import { useMembers } from '../api/teams'
import type { Conversation } from '../api/types'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fieldError } from '../lib/errors'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { CheckIcon, HashIcon, LockIcon } from '../ui/icons'

interface DialogProps {
  teamId: string
  open: boolean
  onClose: () => void
}

/** 一次最多拉多少人，和服务器一样 */
const MAX_PICK = 50

/**
 * 新建频道（像 Teams）：先填名字、说明，选「标准」（团队全员）还是「私密」（只有选的人）；
 * 私密的点「下一步」再从团队成员里选人，标准的直接建好
 */
export function NewChannelDialog({ teamId, open, onClose }: DialogProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const create = useCreateChannel(teamId)
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [isPrivate, setPrivate] = useState(false)
  const [step, setStep] = useState<'details' | 'people'>('details')
  const [picked, setPicked] = useState<string[]>([])

  const close = () => {
    create.reset()
    setName('')
    setTopic('')
    setPrivate(false)
    setStep('details')
    setPicked([])
    onClose()
  }

  const finish = () =>
    create.mutate(
      { name: name.trim(), topic: topic.trim() || undefined, isPrivate, memberIds: isPrivate ? picked : undefined },
      {
        onSuccess: (c) => {
          close()
          navigate(`/t/${teamId}/c/${c.id}`)
        },
        // 名字被占了：回到第一步改名字
        onError: (e) => {
          if ((e as { code?: string }).code === 'channel_name_taken') setStep('details')
        },
      },
    )

  const submitDetails = (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    if (isPrivate) {
      create.reset()
      setStep('people')
    } else finish()
  }

  const nameTaken = (create.error as { code?: string } | null)?.code === 'channel_name_taken'

  if (step === 'people') {
    return (
      <Dialog
        open={open}
        title={t('chat.pickChannelPeopleTitle', { name: name.trim() })}
        onClose={close}
        actions={
          <>
            <Button variant="quiet" onClick={() => setStep('details')}>
              {t('chat.previousStep')}
            </Button>
            <Button onClick={finish} busy={create.isPending}>
              {t('chat.createChannel')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('chat.pickChannelPeopleLead')}</p>
        <TeamPeoplePicker teamId={teamId} exclude={[]} picked={picked} onChange={setPicked} />
        <ErrorNotice error={create.error} />
      </Dialog>
    )
  }

  return (
    <Dialog open={open} title={t('chat.newChannelTitle')} onClose={close}>
      <form onSubmit={submitDetails} noValidate>
        <p className="dialog-text">{t('chat.newChannelLead')}</p>
        <TextField
          label={t('chat.channelName')}
          placeholder={t('chat.channelNamePlaceholder')}
          value={name}
          maxLength={80}
          required
          autoFocus
          onChange={(e) => {
            setName(e.target.value)
            if (nameTaken) create.reset()
          }}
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
                <HashIcon width={15} height={15} /> {t('chat.standard')}
              </span>
              <span className="role-option-hint">{t('chat.standardHint')}</span>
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
            {isPrivate ? t('chat.nextStep') : t('chat.createChannel')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * 从团队成员里选人（按名字搜），自己和 exclude 里的人不在名单上。建私密频道、往私密频道里加人都用它
 */
export function TeamPeoplePicker({ teamId, exclude, picked, onChange }: {
  teamId: string
  /** 已经在里面的人，不让再选 */
  exclude: readonly string[]
  picked: string[]
  onChange: (picked: string[]) => void
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const members = useMembers(teamId)
  const [query, setQuery] = useState('')
  const skip = new Set(exclude)
  const candidates = (members.data ?? []).filter(
    (m) => m.userId !== me?.id && !skip.has(m.userId) && m.displayName.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const toggle = (id: string) =>
    onChange(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length >= MAX_PICK ? picked : [...picked, id])

  return (
    <>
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
      <ErrorNotice error={members.error} />
    </>
  )
}

/** 把团队成员拉进私密频道（频道只能加团队里的人）。小群加人用 NewChatDialog 里的 AddToGroupDialog */
export function PeopleDialog({ teamId, open, onClose, conversation }: DialogProps & { conversation: Conversation }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [picked, setPicked] = useState<string[]>([])
  const addMembers = useMutation({
    mutationFn: (userIds: string[]) => post<Conversation>(`/api/conversations/${conversation.id}/members`, { userIds }),
    onSuccess: (c) => upsertConversation(client, c),
  })

  const close = () => {
    setPicked([])
    addMembers.reset()
    onClose()
  }

  return (
    <Dialog
      open={open}
      title={t('chat.addPeopleTitle')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => addMembers.mutate(picked, { onSuccess: close })} disabled={picked.length === 0} busy={addMembers.isPending}>
            {t('chat.addPeopleSubmit', { count: picked.length })}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.addPeopleLead')}</p>
      {open && <TeamPeoplePicker teamId={teamId} exclude={conversation.memberIds} picked={picked} onChange={setPicked} />}
      <ErrorNotice error={addMembers.error} />
    </Dialog>
  )
}
