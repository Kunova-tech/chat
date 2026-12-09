import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useAddChannelMembers, useConversations, useRemoveChannelMember } from '../api/conversations'
import { useMembers, useTeams } from '../api/teams'
import type { Conversation } from '../api/types'
import { useColleagues } from '../api/users'
import { FullPageLoading } from '../app/FullPageLoading'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { ArrowLeftIcon, UserPlusIcon } from '../ui/icons'
import { ChannelHeroIcon } from './ChannelIconPicker'
import { ChannelSettingsEdit, ChannelSettingsView } from './ChannelSettings'
import { DeleteChannelDialog } from './DeleteChannelDialog'
import { canCreateChannel, canManageChannel } from './listRules'
import { usePeopleMap } from './names'
import { PersonCard } from './PersonCard'

/**
 * 管理频道页（/t/:teamId/c/:id/info）：点频道顶部的频道名、人数、⋯ 里的「管理频道」进来，左上角返回回到频道。
 * 和群信息页一样的样子：上面居中大 #、频道名和人数，下面「设置」（名字、说明、公告模式、谁能开话题）和「成员」两块卡片，
 * 能管的人最下面有「删除频道」。电脑上够宽时左右两栏，成员在右边。
 * 能管频道的人在这里改、加人移人；别人只能看。以前是分「成员」「设置」两页的弹窗，改成一整页
 */
export function ChannelInfoPage() {
  const { t } = useTranslation()
  const { teamId = '', conversationId } = useParams()
  const list = useConversations(teamId)
  const team = useTeams().data?.find((x) => x.id === teamId)
  const me = useMe().data!
  const c = list.data?.find((x) => x.id === conversationId)
  const manage = !!c && canManageChannel(c, team, me)
  const [cardFor, setCardFor] = useState<string | null>(null)

  const heading = c ? t(manage ? 'chat.manageChannelTitle' : 'chat.channelDialogTitle', { name: c.name ?? '' }) : ''
  useEffect(() => {
    if (!heading) return
    const previous = document.title
    document.title = heading
    return () => {
      document.title = previous
    }
  }, [heading])

  if (list.isPending) return <FullPageLoading />
  // 频道没了（删了、被移出）：回团队；话题没有这一页，回话题
  if (!c || c.type !== 'channel') return <Navigate to={`/t/${teamId}`} replace />
  if (c.parentId) return <Navigate to={`/t/${teamId}/c/${c.id}`} replace />
  const back = `/t/${teamId}/c/${c.id}`
  return (
    <div className="group-info-page channel-info-page">
      <header className="convo-head">
        <Link to={back} className="icon-button icon-button-small group-info-back" aria-label={t('common.back')}>
          <ArrowLeftIcon />
        </Link>
        <h1 className="convo-title name-clip">{heading}</h1>
      </header>
      <div className="group-info-scroll">
        <div className="group-info-content">
          <div className="group-hero">
            <ChannelHeroIcon conversation={c} editable={manage} />
            <h2 className="group-hero-name name-wrap"># {c.name}</h2>
            <p className="group-hero-sub">
              {t('teams.memberCount', { count: c.memberIds.length })}
              {team && ` · ${team.name}`}
            </p>
          </div>

          <section className="group-card group-card-profile" aria-labelledby={`channel-settings-${c.id}`}>
            <h3 className="group-card-title" id={`channel-settings-${c.id}`}>
              {t('chat.channelTabSettings')}
            </h3>
            {manage ? <ChannelSettingsEdit conversation={c} /> : <ChannelSettingsView conversation={c} />}
          </section>

          <div className="channel-people">
            <ChannelMembersCard conversation={c} canManage={manage} onPerson={setCardFor} />
            {manage && (c.isPrivate || c.isDefault) && <ChannelAddPeopleCard conversation={c} />}
          </div>

          {manage && !c.isDefault && <DeleteChannelCard conversation={c} home={`/t/${teamId}`} />}
        </div>
      </div>
      <PersonCard userId={cardFor ?? ''} open={cardFor !== null} onClose={() => setCardFor(null)} />
    </div>
  )
}

/**
 * 「添加成员」：直接列出还没在这个频道里的人，点「添加」马上加进来（不用再开选人弹窗）。
 * 团队里还没进频道的人一直列着；负责人在上面搜，还能搜到全公司的同事（不在团队的会一起进团队）；后来不是负责人的频道建立人只能加团队里的人。
 * 默认频道是团队全员：这里列的是还不在团队里的同事，加进来就是加进团队
 */
function ChannelAddPeopleCard({ conversation: c }: { conversation: Conversation }) {
  const { t } = useTranslation()
  const me = useMe().data
  const team = useTeams().data?.find((x) => x.id === c.teamId)
  const wide = !!team && canCreateChannel(team, me?.role)
  const members = useMembers(c.teamId ?? '')
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  // 团队外的同事：搜的时候才查（默认频道不用搜也列，那里能加的本来就是团队外的人）
  const outside = wide && (q !== '' || !!c.isDefault)
  const colleagues = useColleagues(query, outside, 50)
  const add = useAddChannelMembers(c.id)
  const roles = new Map((members.data ?? []).map((m) => [m.userId, m.role]))
  const inChannel = new Set(c.memberIds)
  // 团队里还没进来的人一直列着（不受公司人多少影响），团队外的同事接在后面
  const teamPeople = (members.data ?? [])
    .filter((m) => m.displayName.toLowerCase().includes(q))
    .map((m) => ({ id: m.userId, name: m.displayName, avatarUrl: m.avatarUrl, role: m.role as string | undefined }))
  const others = outside
    ? (colleagues.data ?? [])
        .filter((p) => p.active && !roles.has(p.id))
        .map((p) => ({ id: p.id, name: p.displayName, avatarUrl: p.avatarUrl, role: undefined }))
    : []
  // 团队里的人排前面，其余按名字
  const candidates = [...teamPeople, ...others]
    // 默认频道只列还不在团队的人（团队里的人本来都在默认频道）
    .filter((p) => p.id !== me?.id && !inChannel.has(p.id) && !(c.isDefault && p.role))
    .sort((a, b) => Number(!a.role) - Number(!b.role) || a.name.localeCompare(b.name))
  const loaded = members.isSuccess && (!outside || colleagues.isSuccess)
  const titleId = `channel-add-${c.id}`

  return (
    <section className="group-card channel-add-card" aria-labelledby={titleId}>
      <h3 className="group-card-title" id={titleId}>
        {t(c.isDefault ? 'chat.addToTeamTitle' : 'chat.addPeople')}
      </h3>
      <p className="field-hint">
        {c.isDefault
          ? t('chat.addPeopleDefaultLead', { name: c.name ?? '' })
          : wide
            ? t('chat.addPeopleLead')
            : t('chat.addPeopleTeamLead')}
      </p>
      <TextField
        label={wide ? t('chat.searchColleagues') : t('chat.searchPeople')}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {loaded && candidates.length === 0 && (
        <p className="field-hint">{q ? t('chat.noPeople') : t('chat.addNobodyLeft')}</p>
      )}
      <ul className="group-members" aria-label={t('chat.addCandidates')}>
        {candidates.map((p) => (
          <li key={p.id}>
            <div className="group-member-line">
              <div className="group-member">
                <span className="group-member-avatar">
                  <Avatar name={p.name} seed={p.id} size={36} src={p.avatarUrl} />
                </span>
                <span className="group-member-name name-clip" title={p.name}>
                  {p.name}
                </span>
                <span className="group-member-badge">{p.role ? t(`teams.role.${p.role}`) : t('chat.notInTeamShort')}</span>
              </div>
              <Button
                type="button"
                size="small"
                variant="quiet"
                className="group-member-manage"
                busy={add.isPending && add.variables?.[0] === p.id}
                aria-label={t(c.isDefault || !p.role ? 'chat.addToTeam' : 'chat.addToChannel', { name: p.name })}
                onClick={() => add.mutate([p.id])}
              >
                <UserPlusIcon width={16} height={16} />
                {t('chat.addOne')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ErrorNotice error={add.error ?? members.error ?? (outside ? colleagues.error : null)} />
    </section>
  )
}

/**
 * 成员：谁在这个频道里，点人看资料卡。能管的人在私密频道和默认频道里移人（加人在下面的「添加成员」）。
 * 默认频道是团队全员：移人就是移出团队（先确认）
 */
function ChannelMembersCard({ conversation: c, canManage, onPerson }: {
  conversation: Conversation
  canManage: boolean
  onPerson: (id: string) => void
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const people = usePeopleMap(c.teamId)
  const teamName = useTeams().data?.find((x) => x.id === c.teamId)?.name
  const remove = useRemoveChannelMember(c.id)
  const editable = canManage && (c.isPrivate || c.isDefault)
  // 默认频道里移人要先确认：是移出整个团队
  const [confirming, setConfirming] = useState<string | null>(null)
  const nameOf = (id: string) => people.get(id)?.displayName ?? t('chat.formerMember')
  // 自己排第一，其余按名字
  const ids = [...c.memberIds].sort((a, b) =>
    a === me?.id ? -1 : b === me?.id ? 1 : nameOf(a).localeCompare(nameOf(b)),
  )

  return (
    <section className="group-card group-card-members" aria-labelledby={`channel-members-${c.id}`}>
      <h3 className="group-card-title" id={`channel-members-${c.id}`}>
        {t('chat.channelTabMembers', { count: c.memberIds.length })}
      </h3>
      <p className="field-hint">
        {c.isDefault
          ? t('chat.channelMembersDefault')
          : c.isPrivate
            ? t('chat.channelMembersPrivate')
            : t('chat.channelMembersStandard')}
      </p>
      <ul className="group-members" aria-label={t('chat.channelMembers')}>
        {ids.map((id) => {
          const person = people.get(id)
          const label = nameOf(id)
          const row = (
            <>
              <span className="group-member-avatar">
                <Avatar name={label} seed={id} size={36} src={person?.avatarUrl} />
              </span>
              <span className="group-member-name name-clip" title={label}>
                {label}
                {id === me?.id && t('common.you')}
              </span>
              {id === c.createdBy && <span className="group-member-badge">{t('chat.channelCreator')}</span>}
            </>
          )
          return (
            <li key={id}>
              <div className="group-member-line">
                {id === me?.id ? (
                  <div className="group-member">{row}</div>
                ) : (
                  <button type="button" className="group-member" onClick={() => onPerson(id)}>
                    {row}
                  </button>
                )}
                {editable && id !== me?.id && (
                  <Button
                    type="button"
                    size="small"
                    variant="quiet"
                    className="group-member-manage"
                    busy={remove.isPending && remove.variables === id}
                    aria-label={t(c.isDefault ? 'chat.removeFromTeam' : 'chat.removeFromChannel', { name: label })}
                    onClick={() => (c.isDefault ? setConfirming(id) : remove.mutate(id))}
                  >
                    {t('teams.members.remove')}
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <ErrorNotice error={remove.error} />
      <Dialog
        open={confirming !== null}
        title={t('teams.members.removeTitle', { name: confirming ? nameOf(confirming) : '', team: teamName ?? '' })}
        onClose={() => setConfirming(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setConfirming(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() => remove.mutate(confirming!, { onSuccess: () => setConfirming(null) })}
            >
              {t('teams.members.removeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('teams.members.removeBody')}</p>
      </Dialog>
    </section>
  )
}

/** 删除频道单独一块（和群信息页的「解散群组」一样），点了先确认 */
function DeleteChannelCard({ conversation: c, home }: { conversation: Conversation; home: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <section className="group-card group-card-danger">
      <p className="group-danger-text">{t('chat.deleteChannelHint')}</p>
      <Button type="button" variant="danger" onClick={() => setOpen(true)}>
        {t('chat.deleteChannel')}
      </Button>
      <DeleteChannelDialog conversation={c} open={open} onClose={() => setOpen(false)} home={home} />
    </section>
  )
}
