import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { Link, Navigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useAddChannelMembers, useConversations, useRemoveChannelMember, useTransferChannel } from '../api/conversations'
import { useMembers, useTeams } from '../api/teams'
import type { Conversation } from '../api/types'
import { FullPageLoading } from '../app/FullPageLoading'
import { PersonAvatar } from './PersonAvatar'
import { useLastSeenTexts } from './usePresenceText'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { ArrowLeftIcon, UserPlusIcon } from '../ui/icons'
import { ChannelHeroIcon } from './ChannelIconPicker'
import { ChannelSettingsEdit, ChannelSettingsView } from './ChannelSettings'
import { DeleteChannelDialog } from './DeleteChannelDialog'
import { canManageChannel } from './listRules'
import { usePeopleMap } from './names'
import { PersonCard } from './PersonCard'

/**
 * 管理频道页（/t/:teamId/c/:id/info）：点频道顶部的频道名、人数、⋯ 里的「管理频道」进来，左上角返回回到频道。
 * 手机和窄的时候一栏：上面居中大图标、频道名和人数，下面「设置」（名字、说明、公告模式、谁能开话题）和「成员」两块卡片，
 * 能管的人最下面有「删除频道」。电脑上够宽时铺满：上面一条横幅（图标、频道名、说明），下面左边设置、右边成员，成员一行排几个，整页一起滚。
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
  // 手机顶栏和别的子页面一样只写这一页是什么（「管理频道」），频道名在下面大字写一次；浏览器标签页还是带名字的那句
  const mobile = useMobileShell()
  const barTitle = mobile ? t(manage ? 'chat.manageChannel' : 'chat.channelMembers') : heading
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
        <Link to={back} className="icon-button icon-button-small group-info-back" data-app-back aria-label={t('common.back')}>
          <ArrowLeftIcon />
        </Link>
        <h1 className="convo-title name-clip">{barTitle}</h1>
      </header>
      <div className="group-info-scroll">
        <div className={manage ? 'group-info-content is-manage' : 'group-info-content'}>
          <div className="group-hero">
            <ChannelHeroIcon conversation={c} editable={manage} />
            <div className="group-hero-text">
              <h2 className="group-hero-name name-wrap">{mobile ? c.name : `# ${c.name}`}</h2>
              <p className="group-hero-sub">
                {t('teams.memberCount', { count: c.memberIds.length })}
                {team && ` · ${team.name}`}
              </p>
              {!mobile && c.topic && <p className="channel-hero-topic name-wrap">{c.topic}</p>}
            </div>
          </div>

          <section className="group-card group-card-profile" aria-labelledby={`channel-settings-${c.id}`}>
            <h3 className="group-card-title" id={`channel-settings-${c.id}`}>
              {t('chat.channelTabSettings')}
            </h3>
            {manage ? <ChannelSettingsEdit conversation={c} /> : <ChannelSettingsView conversation={c} compact={!mobile} />}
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
 * 「添加成员」：直接列出团队里还没在这个频道的人，点「添加」马上加进来（不用再开选人弹窗），上面的框按名字筛。
 * 只能加团队里的人，团队外的同事搜不到（进团队在管理后台的团队页）。默认频道一样：列团队里被移出过这个频道的人。
 * 加好一个就清掉搜索词、光标回到框里，接着加下一个
 */
function ChannelAddPeopleCard({ conversation: c }: { conversation: Conversation }) {
  const { t } = useTranslation()
  const me = useMe().data
  const members = useMembers(c.teamId ?? '')
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const q = query.trim().toLowerCase()
  const add = useAddChannelMembers(c.id)
  const inChannel = new Set(c.memberIds)
  // 只列团队里还没进来的人，按名字排
  const candidates = (members.data ?? [])
    .filter((m) => m.userId !== me?.id && !inChannel.has(m.userId) && m.displayName.toLowerCase().includes(q))
    .map((m) => ({ id: m.userId, name: m.displayName, avatarUrl: m.avatarUrl, role: m.role }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const loaded = members.isSuccess
  const titleId = `channel-add-${c.id}`

  return (
    <section className="group-card channel-add-card" aria-labelledby={titleId}>
      <h3 className="group-card-title" id={titleId}>
        {t('chat.addPeople')}
      </h3>
      <p className="field-hint">{t('chat.addPeopleTeamLead')}</p>
      <TextField
        ref={search}
        label={t('chat.searchPeople')}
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
                  <PersonAvatar name={p.name} userId={p.id} size={36} src={p.avatarUrl} />
                </span>
                <span className="group-member-name name-clip" title={p.name}>
                  {p.name}
                </span>
                <span className="group-member-badge">{t(`teams.role.${p.role}`)}</span>
              </div>
              <Button
                type="button"
                size="small"
                variant="quiet"
                className="group-member-manage"
                busy={add.isPending && add.variables?.[0] === p.id}
                aria-label={t('chat.addToChannel', { name: p.name })}
                onClick={() =>
                  add.mutate([p.id], {
                    // 加好了这一行就没了：光标回到搜索框，搜过的词清掉，接着找下一个
                    onSuccess: () => {
                      if (query) setQuery('')
                      search.current?.focus()
                    },
                  })
                }
              >
                <UserPlusIcon width={16} height={16} />
                {t('chat.addOne')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ErrorNotice error={add.error ?? members.error} />
    </section>
  )
}

/**
 * 成员：谁在这个频道里，点人看资料卡。能管的人在私密频道和默认频道里移人（加人在下面的「添加成员」）。
 * 选人的频道里，管它的人还能把频道主「转让」给频道里的另一个人（先确认，转了自己就是普通成员）。
 * 移人只移出这个频道，人还在团队里（默认频道也一样；移出团队在管理后台的团队页）
 */
function ChannelMembersCard({ conversation: c, canManage, onPerson }: {
  conversation: Conversation
  canManage: boolean
  onPerson: (id: string) => void
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const people = usePeopleMap(c.teamId)
  const lastSeenOf = useLastSeenTexts()
  const remove = useRemoveChannelMember(c.id)
  const editable = canManage && (c.isPrivate || c.isDefault)
  // 默认频道和老的标准频道归团队负责人，没有频道主可转
  const transferable = canManage && c.isPrivate && !c.isDefault
  const [transferTo, setTransferTo] = useState<string | null>(null)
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
                <PersonAvatar name={label} userId={id} size={36} src={person?.avatarUrl} active={person?.active !== false} />
              </span>
              <span className="group-member-lines">
                <span className="group-member-name name-clip" title={label}>
                  {label}
                  {id === me?.id && t('common.you')}
                </span>
                {person?.active !== false && id !== me?.id && lastSeenOf(id) && <span className="group-member-seen name-clip">{lastSeenOf(id)}</span>}
              </span>
              {id === c.createdBy && <span className="group-member-badge group-owner-badge">{t('chat.channelCreator')}</span>}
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
                {transferable && id !== me?.id && id !== c.createdBy && person && person.active !== false && (
                  <Button
                    type="button"
                    size="small"
                    variant="quiet"
                    className="group-member-manage"
                    aria-label={t('chat.channelTransferTo', { name: label })}
                    onClick={() => setTransferTo(id)}
                  >
                    {t('chat.channelTransfer')}
                  </Button>
                )}
                {editable && id !== me?.id && (
                  <Button
                    type="button"
                    size="small"
                    variant="quiet"
                    className="group-member-manage"
                    busy={remove.isPending && remove.variables === id}
                    aria-label={t('chat.removeFromChannel', { name: label })}
                    onClick={() => remove.mutate(id)}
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
      <TransferChannelDialog
        conversation={c}
        userId={transferTo}
        name={transferTo ? nameOf(transferTo) : ''}
        onClose={() => setTransferTo(null)}
      />
    </section>
  )
}

/** 转让频道主前确认一次：转了以后自己是普通成员，管不了这个频道了（要新频道主再转回来） */
function TransferChannelDialog({ conversation: c, userId, name, onClose }: {
  conversation: Conversation
  userId: string | null
  name: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const transfer = useTransferChannel(c.id)
  const close = () => {
    transfer.reset()
    onClose()
  }
  return (
    <Dialog
      open={userId !== null}
      title={t('chat.channelTransferTitle', { name })}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button busy={transfer.isPending} onClick={() => transfer.mutate(userId!, { onSuccess: close })}>
            {t('chat.channelTransferConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.channelTransferBody', { name })}</p>
      <ErrorNotice error={transfer.error} />
    </Dialog>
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
