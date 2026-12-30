import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useMe } from '../api/account'
import { useAddChannelMembers, useCreateChannel } from '../api/conversations'
import { useMembers } from '../api/teams'
import type { Conversation } from '../api/types'
import { useColleagues } from '../api/users'
import { departmentLabel } from '../profile/details'
import { fieldError } from '../lib/errors'
import { PersonAvatar } from './PersonAvatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { CheckIcon } from '../ui/icons'
import { savePicture, useIconChooser } from './iconChooser'
import { PeopleChipField } from './PeopleChipField'

interface DialogProps {
  teamId: string
  open: boolean
  onClose: () => void
}

/** 一次最多拉多少人，和服务器一样 */
const MAX_PICK = 50

/**
 * 新建频道（像 Teams）：先填名字、说明，点「下一步」选人。每个频道各自拉人，
 * 只能选团队里的人（进团队在管理后台的团队页）
 */
export function NewChannelDialog({ teamId, open, onClose }: DialogProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const create = useCreateChannel(teamId)
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [step, setStep] = useState<'details' | 'people'>('details')
  const [picked, setPicked] = useState<string[]>([])
  const client = useQueryClient()
  const icon = useIconChooser(t('chat.channelIcon'))

  const close = () => {
    create.reset()
    setName('')
    setTopic('')
    setStep('details')
    setPicked([])
    icon.reset()
    onClose()
  }

  const finish = () =>
    create.mutate(
      { name: name.trim(), topic: topic.trim() || undefined, isPrivate: true, memberIds: picked, ...(icon.emoji ? { icon: icon.emoji } : {}) },
      {
        onSuccess: async (c) => {
          // 图片要等频道建好才能传；传不上频道照样建好，在管理频道里再传
          await savePicture(client, c.id, icon.draft).catch(() => undefined)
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
    create.reset()
    setStep('people')
  }

  const nameTaken = (create.error as { code?: string } | null)?.code === 'channel_name_taken'

  if (step === 'people') {
    return (
      <Dialog
        open={open}
        title={t('chat.pickChannelPeopleTitle', { name: name.trim() })}
        onClose={close}
        // 上一步已经填了名字，这一步一个人没选也不能误关
        keepOpen
        actions={
          <>
            <Button variant="quiet" className="dialog-action-start" onClick={close}>
              {t('common.cancel')}
            </Button>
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
        <div className="topic-name-row">
          {icon.button}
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
        </div>
        {icon.panel}
        <TextField
          label={t('chat.channelTopic')}
          hint={t('chat.optional')}
          value={topic}
          maxLength={250}
          onChange={(e) => setTopic(e.target.value)}
        />
        {!nameTaken && create.error ? <ErrorNotice error={create.error} /> : null}
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!name.trim()}>
            {t('chat.nextStep')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** 选人名单里的一个人 */
interface Candidate {
  id: string
  name: string
  avatarUrl: string | null
  /** 名字下面的小字：团队角色，或者「不在团队，会一起加进来」 */
  meta: string
}

/**
 * 给频道、团队选人（按名字或邮箱搜），自己和 exclude 里的人不在名单上。wide 时（管理员往团队里加人）从全公司的在职同事里选；
 * 不然只能选团队成员（建频道、往频道里加人）。
 * 和新聊天一样：选上的人变成搜索框里的小标签，选了一个就清掉搜索词、光标留在框里，接着搜下一个
 */
export function TeamPeoplePicker({ teamId, wide = false, exclude, picked, onChange }: {
  teamId: string
  wide?: boolean
  /** 已经在里面的人，不让再选 */
  exclude: readonly string[]
  picked: string[]
  onChange: (picked: string[]) => void
}) {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const members = useMembers(teamId)
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  // 选上的人记下名字：换了搜索词他不在名单上了，框里的小标签还能显示
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map())
  const colleagues = useColleagues(query, wide, MAX_PICK)
  const skip = new Set(exclude)
  const q = query.trim().toLowerCase()
  const roles = new Map((members.data ?? []).map((m) => [m.userId, m.role]))
  const all: Candidate[] = wide
    ? (colleagues.data ?? [])
        .filter((p) => p.active)
        .map((p) => ({
          id: p.id,
          name: p.displayName,
          avatarUrl: p.avatarUrl,
          // 不在团队里的人写部门和邮箱，好分清同名的人（「会一起加进团队」弹窗上面已经说了）
          meta: roles.has(p.id)
            ? t(`teams.role.${roles.get(p.id)}`)
            : [departmentLabel(p.department, i18n.language), p.email].filter(Boolean).join(' · ') || t('chat.notInTeam'),
        }))
    : (members.data ?? [])
        .filter((m) => m.displayName.toLowerCase().includes(q) || (m.email ?? '').toLowerCase().includes(q))
        .map((m) => ({ id: m.userId, name: m.displayName, avatarUrl: m.avatarUrl, meta: t(`teams.role.${m.role}`) }))
  const candidates = all.filter((p) => p.id !== me?.id && !skip.has(p.id))
  const loaded = wide ? colleagues.isSuccess : members.isSuccess
  // 小标签：先用选的时候记下的名字，没记下的（一打开就选好的）从团队成员里找
  const memberNames = new Map((members.data ?? []).map((m) => [m.userId, m.displayName]))
  const chips = picked.flatMap((id) => {
    const name = names.get(id) ?? memberNames.get(id)
    return name ? [{ id, name }] : []
  })
  const unpick = (id: string) => onChange(picked.filter((x) => x !== id))

  // 点了名单里的人：选上（再点一下是不选），清掉搜索词，光标回到框里接着搜
  const pick = (p: Candidate) => {
    if (picked.includes(p.id)) unpick(p.id)
    else if (picked.length < MAX_PICK) {
      setNames((m) => new Map(m).set(p.id, p.name))
      onChange([...picked, p.id])
    }
    if (query) setQuery('')
    inputRef.current?.focus()
  }

  return (
    <>
      <PeopleChipField
        label={wide ? t('chat.searchColleagues') : t('chat.searchPeople')}
        showLabel
        query={query}
        onQuery={setQuery}
        picked={chips}
        onUnpick={unpick}
        inputRef={inputRef}
        autoFocus
      />
      {picked.length >= MAX_PICK && (
        <p className="dialog-text pick-note" role="status">
          {t('chat.pickMax', { count: MAX_PICK })}
        </p>
      )}
      {candidates.length === 0 && loaded && <p className="dialog-text">{t('chat.noPeople')}</p>}
      <ul className="pick-list" aria-label={t('chat.searchPeople')}>
        {candidates.map((p) => {
          const selected = picked.includes(p.id)
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`pick-row pick-person${selected ? ' is-picked' : ''}`}
                aria-pressed={selected}
                onClick={() => pick(p)}
              >
                <PersonAvatar name={p.name} userId={p.id} size={32} src={p.avatarUrl} />
                <span className="pick-text">
                  <span className="pick-name name-clip" title={p.name}>
                    {p.name}
                  </span>
                  <span className="pick-meta">{p.meta}</span>
                </span>
                <span className="pick-check" aria-hidden="true">
                  {selected && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorNotice error={wide ? colleagues.error : members.error} />
    </>
  )
}

/**
 * 往频道里拉人（默认频道也一样）：只能拉团队里的人，进团队在管理后台的团队页。小群加人用 NewChatDialog 里的 AddToGroupDialog
 */
export function PeopleDialog({ teamId, open, onClose, conversation }: DialogProps & { conversation: Conversation }) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<string[]>([])
  const addMembers = useAddChannelMembers(conversation.id)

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
      <p className="dialog-text">{t('chat.addPeopleTeamLead')}</p>
      {open && (
        <TeamPeoplePicker
          teamId={teamId}
          exclude={conversation.memberIds}
          picked={picked}
          onChange={setPicked}
        />
      )}
      <ErrorNotice error={addMembers.error} />
    </Dialog>
  )
}
