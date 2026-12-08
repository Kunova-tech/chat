import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { useDeleteChannel, useRemoveChannelMember } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Conversation } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { UserPlusIcon } from '../ui/icons'
import { usePeopleMap } from './names'

/**
 * 频道成员：谁在这个频道里。能管频道的人（建立人、团队负责人、管理员）在这里加人、移人。
 * 默认频道是团队全员：在这里加人就是加进团队，移人就是移出团队（先确认）
 */
export function ChannelMembersDialog({ conversation: c, canManage, open, onClose, onAdd }: {
  conversation: Conversation
  canManage: boolean
  open: boolean
  onClose: () => void
  onAdd: () => void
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
    <Dialog
      open={open}
      title={t('chat.channelMembersTitle', { name: c.name ?? '', count: c.memberIds.length })}
      onClose={() => {
        remove.reset()
        onClose()
      }}
      actions={
        <Button variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <p className="dialog-text">
        {c.isDefault
          ? t('chat.channelMembersDefault')
          : c.isPrivate
            ? t('chat.channelMembersPrivate')
            : t('chat.channelMembersStandard')}
      </p>
      {editable && (
        <div className="page-actions">
          {/* 只叫 onAdd：外面换成加人弹窗，这个弹窗跟着关 */}
          <Button onClick={onAdd}>
            <UserPlusIcon width={16} height={16} />
            {t('chat.addPeople')}
          </Button>
        </div>
      )}
      <ul className="pick-list channel-members" aria-label={t('chat.channelMembers')}>
        {ids.map((id) => (
          <li key={id} className="pick-row">
            <Avatar name={nameOf(id)} seed={id} size={32} src={people.get(id)?.avatarUrl} />
            <span className="pick-text">
              <span className="pick-name name-clip" title={nameOf(id)}>
                {nameOf(id)}
                {id === me?.id && <span className="muted">{t('common.you')}</span>}
              </span>
              {id === c.createdBy && <span className="pick-meta">{t('chat.channelCreator')}</span>}
            </span>
            {editable && id !== me?.id && (
              <Button
                size="small"
                variant="quiet"
                busy={remove.isPending && remove.variables === id}
                aria-label={t(c.isDefault ? 'chat.removeFromTeam' : 'chat.removeFromChannel', { name: nameOf(id) })}
                onClick={() => (c.isDefault ? setConfirming(id) : remove.mutate(id))}
              >
                {t('teams.members.remove')}
              </Button>
            )}
          </li>
        ))}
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
    </Dialog>
  )
}

/** 删频道前确认：消息和文件一起删，找不回来 */
export function DeleteChannelDialog({ conversation: c, open, onClose, home }: {
  conversation: Conversation
  open: boolean
  onClose: () => void
  /** 删好回到哪 */
  home: string
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const remove = useDeleteChannel(() => {
    onClose()
    navigate(home, { replace: true })
  })
  const close = () => {
    remove.reset()
    onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('chat.deleteChannelTitle', { name: c.name ?? '' })}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            busy={remove.isPending}
            onClick={() => remove.mutate(c.id)}
          >
            {t('chat.deleteChannelConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.deleteChannelBody', { count: c.memberIds.length })}</p>
      <ErrorNotice error={remove.error} />
    </Dialog>
  )
}
