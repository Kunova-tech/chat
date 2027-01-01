import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useAddChannelMembers, useRemoveChannelMember } from '../api/conversations'
import { useMembers } from '../api/teams'
import type { Conversation, Member } from '../api/types'
import { allDepartments, departmentLabel } from '../profile/details'
import { PersonAvatar } from './PersonAvatar'
import { useLastSeenTexts } from './usePresenceText'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { UserPlusIcon } from '../ui/icons'

/*
 * 频道里的工作组（ADR-0035）：和话题一样挂在频道下面，但成员由频道主单独选，团队里的人都能选，不用先在频道里。
 * 员工只看得到自己在的工作组；不在频道的人看不到频道本身（左栏 OutsideChannels 只写个名字）；频道主在每个工作组里，移不掉。
 */

/** 能选的人（不含自己）：频道里的在前，团队里别的人在后，各自按名字排 */
function useTeamPeople(channel: Conversation) {
  const me = useMe().data
  const members = useMembers(channel.teamId ?? '')
  const inChannel = new Set(channel.memberIds)
  const people = (members.data ?? [])
    .filter((m) => m.userId !== me?.id)
    .sort((a, b) =>
      Number(inChannel.has(b.userId)) - Number(inChannel.has(a.userId)) || a.displayName.localeCompare(b.displayName),
    )
  return { people, inChannel, members }
}

/** 部门快捷按钮：频道里有人的部门各一个，点了把这个部门的人都勾上（已经勾上的不动）；在几个部门的人每个部门都算 */
function departmentsOf(people: Member[], language: string) {
  const byId = new Map<string, { id: string; name: string; ids: string[] }>()
  for (const p of people) {
    for (const d of allDepartments(p)) {
      const name = departmentLabel(d, language)
      if (!name) continue
      const entry = byId.get(d.id) ?? { id: d.id, name, ids: [] }
      entry.ids.push(p.userId)
      byId.set(entry.id, entry)
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** 不在频道里的人名字后面的小标记：免得拉错人 */
function OutsideBadge() {
  const { t } = useTranslation()
  return <span className="group-member-badge is-outside">{t('workgroups.notInChannel')}</span>
}

/** 新建工作组时选人：团队里的人一个个勾，或者「按部门选」一次勾上频道里的一个部门 */
export function WorkgroupPeoplePicker({ channel, picked, onChange }: {
  channel: Conversation
  picked: string[]
  onChange: (picked: string[]) => void
}) {
  const { t, i18n } = useTranslation()
  const { people, inChannel, members } = useTeamPeople(channel)
  const departments = departmentsOf(people.filter((p) => inChannel.has(p.userId)), i18n.language)
  const chosen = new Set(picked)
  const toggle = (id: string) => onChange(chosen.has(id) ? picked.filter((x) => x !== id) : [...picked, id])

  return (
    <fieldset className="workgroup-picker">
      <legend className="field-label">{t('workgroups.pickPeople')}</legend>
      <p className="field-hint">{t('workgroups.pickLead', { channel: channel.name ?? '' })}</p>
      {departments.length > 0 && (
        <div className="workgroup-departments">
          <span className="field-hint">{t('workgroups.byDepartment')}</span>
          {departments.map((d) => (
            <Button
              key={d.id}
              type="button"
              size="small"
              variant="quiet"
              aria-label={t('workgroups.pickDepartment', { name: d.name, count: d.ids.length })}
              onClick={() => onChange([...picked, ...d.ids.filter((id) => !chosen.has(id))])}
            >
              {d.name}
            </Button>
          ))}
        </div>
      )}
      <ul className="group-members workgroup-candidates">
        {people.map((p) => (
          <li key={p.userId}>
            <label className="group-member workgroup-candidate">
              <input type="checkbox" checked={chosen.has(p.userId)} onChange={() => toggle(p.userId)} />
              <span className="group-member-avatar">
                <PersonAvatar name={p.displayName} userId={p.userId} size={32} src={p.avatarUrl} />
              </span>
              <span className="group-member-name name-clip" title={p.displayName}>
                {p.displayName}
              </span>
              {p.department && <span className="group-member-badge">{departmentLabel(p.department, i18n.language)}</span>}
              {!inChannel.has(p.userId) && <OutsideBadge />}
            </label>
          </li>
        ))}
      </ul>
      <ErrorNotice error={members.error} />
    </fieldset>
  )
}

/**
 * 工作组成员：谁在里面，频道主能移人（自己和频道主那一行不能移），下面列团队里还没进来的人（频道里的在前），点「添加」直接加。
 * 不是频道主只看名单
 */
export function WorkgroupMembersDialog({ workgroup, channel, canManage, open, onClose }: {
  workgroup: Conversation
  channel: Conversation | undefined
  canManage: boolean
  open: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const members = useMembers(workgroup.teamId ?? '')
  const add = useAddChannelMembers(workgroup.id)
  const remove = useRemoveChannelMember(workgroup.id)
  const lastSeenOf = useLastSeenTexts(open)
  const byId = new Map((members.data ?? []).map((m) => [m.userId, m]))
  const nameOf = (id: string) => byId.get(id)?.displayName ?? t('chat.formerMember')
  const inside = new Set(workgroup.memberIds)
  // 自己排第一，其余按名字
  const ids = [...workgroup.memberIds].sort((a, b) =>
    a === me?.id ? -1 : b === me?.id ? 1 : nameOf(a).localeCompare(nameOf(b)),
  )
  const owner = channel?.createdBy ?? null
  const inChannel = new Set(channel?.memberIds)
  // 看得到频道的人才标「不在频道」；自己就不在频道里的人分不出来，不标
  const isOutside = (id: string) => !!channel && byId.has(id) && !inChannel.has(id)
  const candidates = canManage && channel
    ? [...byId.keys()]
        .filter((id) => !inside.has(id))
        .sort((a, b) => Number(isOutside(a)) - Number(isOutside(b)) || nameOf(a).localeCompare(nameOf(b)))
    : []
  const close = () => {
    add.reset()
    remove.reset()
    onClose()
  }

  const person = (id: string) => {
    const m = byId.get(id)
    return (
      <div className="group-member">
        <span className="group-member-avatar">
          <PersonAvatar name={nameOf(id)} userId={id} size={32} src={m?.avatarUrl} />
        </span>
        <span className="group-member-lines">
          <span className="group-member-name name-clip" title={nameOf(id)}>
            {nameOf(id)}
            {id === me?.id && t('common.you')}
          </span>
          {id !== me?.id && lastSeenOf(id) && <span className="group-member-seen name-clip">{lastSeenOf(id)}</span>}
        </span>
        {id === owner ? (
          <span className="group-member-badge">{t('workgroups.owner')}</span>
        ) : (
          m?.department && <span className="group-member-badge">{departmentLabel(m.department, i18n.language)}</span>
        )}
        {isOutside(id) && <OutsideBadge />}
      </div>
    )
  }

  return (
    <Dialog
      open={open}
      title={t('workgroups.membersTitle', { name: workgroup.name ?? '' })}
      onClose={close}
      actions={
        <Button variant="quiet" onClick={close}>
          {t('common.close')}
        </Button>
      }
    >
      <p className="dialog-text">{t('workgroups.membersLead')}</p>
      <ul className="group-members" aria-label={t('workgroups.members')}>
        {ids.map((id) => (
          <li key={id}>
            <div className="group-member-line">
              {person(id)}
              {canManage && id !== me?.id && id !== owner && (
                <Button
                  type="button"
                  size="small"
                  variant="quiet"
                  className="group-member-manage"
                  busy={remove.isPending && remove.variables === id}
                  aria-label={t('workgroups.removeFrom', { name: nameOf(id) })}
                  onClick={() => remove.mutate(id)}
                >
                  {t('workgroups.remove')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {canManage && (
        <>
          <h3 className="group-card-title workgroup-add-title">{t('workgroups.addTitle')}</h3>
          {members.isSuccess && candidates.length === 0 && <p className="field-hint">{t('workgroups.nobodyLeft')}</p>}
          <ul className="group-members" aria-label={t('workgroups.addTitle')}>
            {candidates.map((id) => (
              <li key={id}>
                <div className="group-member-line">
                  {person(id)}
                  <Button
                    type="button"
                    size="small"
                    variant="quiet"
                    className="group-member-manage"
                    busy={add.isPending && add.variables?.[0] === id}
                    aria-label={t('workgroups.addTo', { name: nameOf(id) })}
                    onClick={() => add.mutate([id])}
                  >
                    <UserPlusIcon width={16} height={16} />
                    {t('workgroups.add')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <ErrorNotice error={add.error ?? remove.error ?? members.error} />
    </Dialog>
  )
}
