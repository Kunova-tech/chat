import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { groupRoles, renameChat, useChats, useDissolveGroup, useSetGroupAdmin, useSetManagePolicy, useTransferOwner } from '../api/chats'
import { upsertConversation, useRemoveChannelMember } from '../api/conversations'
import type { Conversation } from '../api/types'
import { FullPageLoading } from '../app/FullPageLoading'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowLeftIcon, SearchIcon, UserPlusIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { GroupIconEditor } from './GroupIconEditor'
import { conversationTitle, usePeopleMap } from './names'
import { AddToGroupDialog } from './NewChatDialog'
import { presenceDotClass, presenceLabel, useStatusOf } from './presence'
import { useLastSeenTexts } from './usePresenceText'
import { PersonCard } from './PersonCard'

/** 群名最长多少字，和服务器一样 */
const MAX_NAME = 64
/** 成员超过几个人时上面有搜索框 */
const MEMBER_SEARCH_FROM = 8

/**
 * 群信息页（/chat/c/:id/info，只有小群）：点群聊顶部的群名、群头像进来，左上角返回回到聊天。
 * 群图标、群名、锁定开关、成员（标出群主和管理员），点成员看资料卡。
 * 群主和管理员在成员后面有「管理」：设为 / 取消管理员、转让群主（只有群主）、移出群。群主最下面有「解散群组」。
 * 群锁定了，普通成员只能看，不能改群名、图标、拉人。
 * 以前是弹窗，人多了一屏放不下（成员列表挤在一小块里滚），改成整页
 */
export function GroupInfoPage() {
  const { t } = useTranslation()
  const { conversationId } = useParams()
  const chats = useChats()
  const c = chats.data?.find((x) => x.id === conversationId)
  const me = useMe().data!
  const members = usePeopleMap(null)
  const [cardFor, setCardFor] = useState<string | null>(null)
  const title = c ? conversationTitle(c, members, me.id, t) : ''

  useEffect(() => {
    if (!title) return
    const previous = document.title
    document.title = `${t('chat.groupInfo')} · ${title}`
    return () => {
      document.title = previous
    }
  }, [t, title])

  if (chats.isPending) return <FullPageLoading />
  // 群没了（解散了、被移出群）：回聊天列表；是私聊的地址：回那个聊天
  if (!c) return <Navigate to="/chat" replace />
  if (c.type !== 'group') return <Navigate to={`/chat/c/${c.id}`} replace />
  const back = `/chat/c/${c.id}`
  return (
    <div className="group-info-page">
      <header className="convo-head">
        <Link to={back} className="icon-button icon-button-small group-info-back" data-app-back aria-label={t('common.back')}>
          <ArrowLeftIcon />
        </Link>
        {/* 群名在下面的大图标旁边，这里只写「群信息」 */}
        <h1 className="convo-title">{t('chat.groupInfo')}</h1>
      </header>
      <div className="group-info-scroll">
        <div className={groupRoles(c, me.id).isManager ? 'group-info-content is-manage' : 'group-info-content'}>
          <GroupInfoBody conversation={c} onPerson={setCardFor} />
        </div>
      </div>
      <PersonCard userId={cardFor ?? ''} open={cardFor !== null} onClose={() => setCardFor(null)} />
    </div>
  )
}

function GroupInfoBody({ conversation: c, onPerson }: { conversation: Conversation; onPerson: (id: string) => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data!
  const members = usePeopleMap(c.teamId)
  const statusOf = useStatusOf()
  const lastSeenOf = useLastSeenTexts()
  const roles = groupRoles(c, me.id)
  // 正在改的群名，和开始改时的群名；没在改是 null，输入框跟着最新的群名走
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null)
  const latest = c.name ?? ''
  const name = draft?.text ?? latest
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [adding, setAdding] = useState(false)
  // 正在「管理」哪个成员（展开那一行下面的按钮）
  const [managing, setManaging] = useState<string | null>(null)
  const [transferTo, setTransferTo] = useState<string | null>(null)
  const [dissolving, setDissolving] = useState(false)
  const setAdmin = useSetGroupAdmin(c.id)
  const remove = useRemoveChannelMember(c.id)
  const policy = useSetManagePolicy(c.id)

  const trimmed = name.trim()
  const tooLong = trimmed.length > MAX_NAME
  const unchanged = trimmed === latest
  // 改到一半，别人先改了群名：说一声，不悄悄盖掉
  const renamedMeanwhile = draft !== null && draft.base !== latest && !unchanged
  // 没起名时输入框里灰字提示的是成员名字连起来（清空就是恢复成这个）
  const fallback = conversationTitle({ ...c, name: null }, members, me.id, t)
  const nameOf = (id: string) => members.get(id)?.displayName ?? t('chat.formerMember')

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (tooLong || unchanged || saving) return
    setFailed(false)
    setSaving(true)
    try {
      // 存好以后留在这一页：群名跟着推送更新，「保存」按钮变灰
      upsertConversation(client, await renameChat(c.id, trimmed || null))
      setDraft(null)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  /** 我能不能管这个人：群主能管所有人；管理员只能管普通成员（只能移出） */
  const canManage = (id: string) =>
    id !== me.id && id !== roles.ownerId && (roles.isOwner || (roles.isManager && !roles.adminIds.includes(id)))

  // 人多时成员上面有搜索框，按名字找
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = q
    ? c.memberIds.filter((id) => {
        const p = members.get(id)
        return (p?.displayName ?? '').toLowerCase().includes(q)
      })
    : c.memberIds
  const myRole = roles.isOwner ? t('chat.groupYouOwner') : roles.isManager ? t('chat.groupYouAdmin') : null

  return (
    <>
      {/* 顶部居中：大群图标、群名、人数和自己的身份，下面换图标的按钮 */}
      <GroupIconEditor
        conversation={c}
        members={members}
        meId={me.id}
        title={conversationTitle(c, members, me.id, t)}
        readOnly={!roles.canEdit}
      >
        <h2 className="group-hero-name name-wrap">{conversationTitle(c, members, me.id, t)}</h2>
        <p className="group-hero-sub">
          {t('teams.memberCount', { count: c.memberIds.length })}
          {myRole && ` · ${myRole}`}
        </p>
      </GroupIconEditor>

      {/* 群资料：群名、锁定开关 */}
      <section className="group-card group-card-profile" aria-labelledby={`group-profile-${c.id}`}>
        <h3 className="group-card-title" id={`group-profile-${c.id}`}>
          {t('chat.groupProfile')}
        </h3>
        <form className="group-rename" onSubmit={(e) => void save(e)}>
          <label className="field-label" htmlFor={`group-name-${c.id}`}>
            {t('chat.groupName')}
          </label>
          <div className="group-rename-row">
            <input
              id={`group-name-${c.id}`}
              className="input"
              value={name}
              placeholder={fallback}
              readOnly={!roles.canEdit}
              aria-invalid={tooLong || undefined}
              onChange={(e) => {
                const text = e.target.value
                setDraft((d) => (text === latest ? null : { text, base: d?.base ?? latest }))
              }}
            />
            {roles.canEdit && (
              <Button type="submit" busy={saving} disabled={tooLong || unchanged}>
                {t('chat.groupSave')}
              </Button>
            )}
          </div>
          {renamedMeanwhile && (
            <p className="field-hint" role="status">
              {latest ? t('chat.groupRenamedMeanwhile', { name: latest }) : t('chat.groupUnnamedMeanwhile')}
            </p>
          )}
          {tooLong && <p className="field-error">{t('chat.groupNameMax')}</p>}
          {failed && (
            <p className="field-error" role="alert">
              {t('chat.renameFailed')}
            </p>
          )}
        </form>
        {roles.isManager && (
          <div className="group-card-row">
            <Switch
              checked={c.managePolicy === 'admins'}
              disabled={policy.isPending}
              label={t('chat.groupLock')}
              hint={t('chat.groupLockHint')}
              onChange={(on) => policy.mutate(on ? 'admins' : 'everyone')}
            />
          </div>
        )}
        <ErrorNotice error={policy.error} />
      </section>

      {/* 成员：标题和「添加人员」，人多时有搜索框，一人一行 */}
      <section className="group-card group-card-members" aria-labelledby={`group-members-${c.id}`}>
        <div className="group-members-head">
          <h3 className="group-card-title" id={`group-members-${c.id}`}>
            {t('chat.groupMembers', { count: c.memberIds.length })}
          </h3>
          {roles.canEdit && (
            <Button type="button" variant="quiet" size="small" onClick={() => setAdding(true)}>
              <UserPlusIcon width={16} height={16} />
              {t('chat.groupAddPeople')}
            </Button>
          )}
        </div>
        {c.memberIds.length > MEMBER_SEARCH_FROM && (
          <label className="group-member-search">
            <SearchIcon width={16} height={16} aria-hidden="true" />
            <span className="visually-hidden">{t('chat.groupMemberSearch')}</span>
            <input
              type="search"
              value={query}
              maxLength={100}
              placeholder={t('chat.groupMemberSearch')}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
        {shown.length === 0 && <p className="field-hint group-member-none">{t('chat.groupMemberNone')}</p>}
        <ul className="group-members">
          {shown.map((id) => {
            const person = members.get(id)
            const label = person?.displayName ?? t('chat.formerMember')
            const status = statusOf(id)
            const badge = id === roles.ownerId ? t('chat.groupOwner') : roles.adminIds.includes(id) ? t('chat.groupAdmin') : null
            const row = (
              <>
                {/* 在线、离开用头像右下角的小圆点（和聊天列表一样），不再写字；读屏软件照样读出来 */}
                <span className="group-member-avatar">
                  <Avatar name={label} seed={id} size={36} src={person?.avatarUrl} />
                  {person?.active !== false && <span className={presenceDotClass(status)} aria-hidden="true" />}
                </span>
                <span className="group-member-lines">
                  <span className="group-member-name name-clip" title={label}>
                    {label}
                    {id === me.id && t('common.you')}
                    {person?.active !== false && status !== 'offline' && (
                      <span className="visually-hidden">{presenceLabel(status, t)}</span>
                    )}
                  </span>
                  {person?.active !== false && id !== me.id && lastSeenOf(id) && <span className="group-member-seen name-clip">{lastSeenOf(id)}</span>}
                </span>
                {badge && (
                  <span className={id === roles.ownerId ? 'group-member-badge group-owner-badge' : 'group-member-badge'}>{badge}</span>
                )}
                {/* 停用的人还是写出来：不能再找他了，要让人看得见 */}
                {person?.active === false && <span className="group-member-state">{t('chat.cardDeactivated')}</span>}
              </>
            )
            const open = managing === id
            const isAdmin = roles.adminIds.includes(id)
            return (
              <li key={id} className={open ? 'is-managing' : undefined}>
                <div className="group-member-line">
                  {id === me.id ? (
                    <div className="group-member">{row}</div>
                  ) : (
                    <button type="button" className="group-member" onClick={() => onPerson(id)}>
                      {row}
                    </button>
                  )}
                  {canManage(id) && (
                    <Button
                      type="button"
                      variant="quiet"
                      size="small"
                      className="group-member-manage"
                      aria-expanded={open}
                      aria-label={t('chat.groupManageMember', { name: label })}
                      onClick={() => setManaging(open ? null : id)}
                    >
                      {t('chat.groupManage')}
                    </Button>
                  )}
                </div>
                {open && (
                  <div className="group-member-actions">
                    {roles.isOwner && (
                      <Button
                        type="button"
                        variant="quiet"
                        size="small"
                        busy={setAdmin.isPending}
                        onClick={() => setAdmin.mutate({ userId: id, admin: !isAdmin }, { onSuccess: () => setManaging(null) })}
                      >
                        {t(isAdmin ? 'chat.groupUnmakeAdmin' : 'chat.groupMakeAdmin')}
                      </Button>
                    )}
                    {roles.isOwner && person?.active !== false && (
                      <Button type="button" variant="quiet" size="small" onClick={() => setTransferTo(id)}>
                        {t('chat.groupTransfer')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="danger"
                      size="small"
                      busy={remove.isPending}
                      onClick={() => remove.mutate(id, { onSuccess: () => setManaging(null) })}
                    >
                      {t('chat.groupRemove')}
                    </Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <ErrorNotice error={setAdmin.error ?? remove.error} />
      </section>

      {/* 危险操作单独一块：只有群主能解散 */}
      {roles.isOwner && (
        <section className="group-card group-card-danger">
          <p className="group-danger-text">{t('chat.groupDissolveHint')}</p>
          <Button type="button" variant="danger" onClick={() => setDissolving(true)}>
            {t('chat.groupDissolve')}
          </Button>
        </section>
      )}
      <AddToGroupDialog conversation={c} open={adding} onClose={() => setAdding(false)} />
      <TransferOwnerDialog
        conversation={c}
        userId={transferTo}
        name={transferTo ? nameOf(transferTo) : ''}
        onClose={() => setTransferTo(null)}
        onDone={() => {
          setTransferTo(null)
          setManaging(null)
        }}
      />
      <DissolveGroupDialog conversation={c} open={dissolving} onClose={() => setDissolving(false)} />
    </>
  )
}

/** 转让群主前确认一次：转了以后自己变成管理员，不能再转回来（要新群主转） */
function TransferOwnerDialog({ conversation: c, userId, name, onClose, onDone }: {
  conversation: Conversation
  userId: string | null
  name: string
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const transfer = useTransferOwner(c.id)
  const close = () => {
    transfer.reset()
    onClose()
  }
  return (
    <Dialog
      open={userId !== null}
      title={t('chat.groupTransferTitle', { name })}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button busy={transfer.isPending} onClick={() => transfer.mutate(userId!, { onSuccess: onDone })}>
            {t('chat.groupTransferConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.groupTransferBody', { name })}</p>
      <ErrorNotice error={transfer.error} />
    </Dialog>
  )
}

/** 解散群组前确认：消息、文件一起删，所有人都看不到了，不能恢复。解散后离开这个会话页 */
export function DissolveGroupDialog({ conversation: c, open, onClose, onGone }: {
  conversation: Conversation
  open: boolean
  onClose: () => void
  /** 解散成功后（离开页面之前）调用，比如关掉群信息 */
  onGone?: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const dissolve = useDissolveGroup(() => {
    onGone?.()
    navigate('/chat', { replace: true })
  })
  const close = () => {
    dissolve.reset()
    onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('chat.groupDissolveTitle')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={dissolve.isPending} onClick={() => dissolve.mutate(c.id)}>
            {t('chat.groupDissolveConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.groupDissolveBody', { count: c.memberIds.length })}</p>
      <ErrorNotice error={dissolve.error} />
    </Dialog>
  )
}
