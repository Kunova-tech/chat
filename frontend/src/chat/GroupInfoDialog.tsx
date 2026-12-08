import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { groupRoles, renameChat, useDissolveGroup, useSetGroupAdmin, useSetManagePolicy, useTransferOwner } from '../api/chats'
import { statusOf, upsertConversation, usePresence, useRemoveChannelMember } from '../api/conversations'
import type { Conversation } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { UserPlusIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { GroupIconEditor } from './GroupIconEditor'
import { conversationTitle, usePeopleMap } from './names'
import { AddToGroupDialog } from './NewChatDialog'
import { presenceLabel } from './presence'
import { PersonCard } from './PersonCard'

/** 群名最长多少字，和服务器一样 */
const MAX_NAME = 64

/**
 * 群信息（只有小群）：群图标、群名、锁定开关、成员（标出群主和管理员），点成员看资料。
 * 群主和管理员在成员后面有「管理」：设为 / 取消管理员、转让群主（只有群主）、移出群。群主最下面有「解散群组」。
 * 群锁定了，普通成员只能看，不能改群名、图标、拉人
 */
export function GroupInfoDialog({ conversation, open, onClose }: { conversation: Conversation; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  // 资料卡和群信息是并排的两个弹窗（不套在一起），资料卡后开所以盖在上面
  const [cardFor, setCardFor] = useState<string | null>(null)
  return (
    <>
      <Dialog open={open} title={t('chat.groupInfo')} onClose={onClose} wide>
        <GroupInfoBody conversation={conversation} onClose={onClose} onPerson={setCardFor} />
      </Dialog>
      <PersonCard userId={cardFor ?? ''} open={cardFor !== null} onClose={() => setCardFor(null)} />
    </>
  )
}

function GroupInfoBody({ conversation: c, onClose, onPerson }: { conversation: Conversation; onClose: () => void; onPerson: (id: string) => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data!
  const members = usePeopleMap(c.teamId)
  const presence = usePresence().data
  const roles = groupRoles(c, me.id)
  const [name, setName] = useState(c.name ?? '')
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
  const unchanged = trimmed === (c.name ?? '')
  // 没起名时输入框里灰字提示的是成员名字连起来（清空就是恢复成这个）
  const fallback = conversationTitle({ ...c, name: null }, members, me.id, t)
  const nameOf = (id: string) => members.get(id)?.displayName ?? t('chat.formerMember')

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (tooLong || unchanged || saving) return
    setFailed(false)
    setSaving(true)
    try {
      upsertConversation(client, await renameChat(c.id, trimmed || null))
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  /** 我能不能管这个人：群主能管所有人；管理员只能管普通成员（只能移出） */
  const canManage = (id: string) =>
    id !== me.id && id !== roles.ownerId && (roles.isOwner || (roles.isManager && !roles.adminIds.includes(id)))

  return (
    <>
      <GroupIconEditor
        conversation={c}
        members={members}
        meId={me.id}
        title={conversationTitle(c, members, me.id, t)}
        readOnly={!roles.canEdit}
      />
      <form className="group-rename" onSubmit={(e) => void save(e)}>
        <div className="field">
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
              onChange={(e) => setName(e.target.value)}
            />
            {roles.canEdit && (
              <Button type="submit" busy={saving} disabled={tooLong || unchanged}>
                {t('chat.groupSave')}
              </Button>
            )}
          </div>
          {tooLong && <p className="field-error">{t('chat.groupNameMax')}</p>}
          {failed && (
            <p className="field-error" role="alert">
              {t('chat.renameFailed')}
            </p>
          )}
        </div>
      </form>
      {roles.isManager && (
        <Switch
          checked={c.managePolicy === 'admins'}
          disabled={policy.isPending}
          label={t('chat.groupLock')}
          hint={t('chat.groupLockHint')}
          onChange={(on) => policy.mutate(on ? 'admins' : 'everyone')}
        />
      )}
      <ErrorNotice error={policy.error} />
      <div className="group-members-head">
        <h3 className="group-members-title">{t('chat.groupMembers', { count: c.memberIds.length })}</h3>
        {roles.canEdit && (
          <Button type="button" variant="quiet" size="small" onClick={() => setAdding(true)}>
            <UserPlusIcon width={16} height={16} />
            {t('chat.groupAddPeople')}
          </Button>
        )}
      </div>
      <ul className="group-members">
        {c.memberIds.map((id) => {
          const person = members.get(id)
          const label = person?.displayName ?? t('chat.formerMember')
          const status = statusOf(presence, id)
          const badge = id === roles.ownerId ? t('chat.groupOwner') : roles.adminIds.includes(id) ? t('chat.groupAdmin') : null
          const row = (
            <>
              <Avatar name={label} seed={id} size={32} src={person?.avatarUrl} />
              <span className="group-member-name name-clip" title={label}>
                {label}
                {id === me.id && t('common.you')}
              </span>
              {badge && <span className="group-member-badge">{badge}</span>}
              <span className="group-member-state">
                {person?.active === false ? t('chat.cardDeactivated') : status !== 'offline' ? presenceLabel(status, t) : null}
              </span>
            </>
          )
          const open = managing === id
          const isAdmin = roles.adminIds.includes(id)
          return (
            <li key={id}>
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
      <div className="dialog-actions">
        {roles.isOwner && (
          <Button type="button" variant="danger" className="dialog-action-start" onClick={() => setDissolving(true)}>
            {t('chat.groupDissolve')}
          </Button>
        )}
        <Button type="button" variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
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
      <DissolveGroupDialog conversation={c} open={dissolving} onClose={() => setDissolving(false)} onGone={onClose} />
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
