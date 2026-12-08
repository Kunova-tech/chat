import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { renameChat } from '../api/chats'
import { statusOf, upsertConversation, usePresence } from '../api/conversations'
import type { Conversation } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { UserPlusIcon } from '../ui/icons'
import { GroupIconEditor } from './GroupIconEditor'
import { conversationTitle, usePeopleMap } from './names'
import { AddToGroupDialog } from './NewChatDialog'
import { presenceLabel } from './presence'
import { PersonCard } from './PersonCard'

/** 群名最长多少字，和服务器一样 */
const MAX_NAME = 64

/** 群信息（只有小群）：改群名，看成员，点成员看资料。任何成员都能改名 */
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
  const [name, setName] = useState(c.name ?? '')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [adding, setAdding] = useState(false)

  const trimmed = name.trim()
  const tooLong = trimmed.length > MAX_NAME
  const unchanged = trimmed === (c.name ?? '')
  // 没起名时输入框里灰字提示的是成员名字连起来（清空就是恢复成这个）
  const fallback = conversationTitle({ ...c, name: null }, members, me.id, t)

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

  return (
    <>
      <GroupIconEditor conversation={c} members={members} meId={me.id} title={conversationTitle(c, members, me.id, t)} />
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
              aria-invalid={tooLong || undefined}
              onChange={(e) => setName(e.target.value)}
            />
            <Button type="submit" busy={saving} disabled={tooLong || unchanged}>
              {t('chat.groupSave')}
            </Button>
          </div>
          {tooLong && <p className="field-error">{t('chat.groupNameMax')}</p>}
          {failed && (
            <p className="field-error" role="alert">
              {t('chat.renameFailed')}
            </p>
          )}
        </div>
      </form>
      <div className="group-members-head">
        <h3 className="group-members-title">{t('chat.groupMembers', { count: c.memberIds.length })}</h3>
        <Button type="button" variant="quiet" size="small" onClick={() => setAdding(true)}>
          <UserPlusIcon width={16} height={16} />
          {t('chat.groupAddPeople')}
        </Button>
      </div>
      <ul className="group-members">
        {c.memberIds.map((id) => {
          const person = members.get(id)
          const label = person?.displayName ?? t('chat.formerMember')
          const status = statusOf(presence, id)
          const row = (
            <>
              <Avatar name={label} seed={id} size={32} src={person?.avatarUrl} />
              <span className="group-member-name name-clip" title={label}>
                {label}
                {id === me.id && t('common.you')}
              </span>
              <span className="group-member-state">
                {person?.active === false ? t('chat.cardDeactivated') : status !== 'offline' ? presenceLabel(status, t) : null}
              </span>
            </>
          )
          return (
            <li key={id}>
              {id === me.id ? (
                <div className="group-member">{row}</div>
              ) : (
                <button type="button" className="group-member" onClick={() => onPerson(id)}>
                  {row}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <div className="dialog-actions">
        <Button type="button" variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
      <AddToGroupDialog conversation={c} open={adding} onClose={() => setAdding(false)} />
    </>
  )
}
