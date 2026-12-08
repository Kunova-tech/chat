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
import { ChannelSettingsEdit, ChannelSettingsView } from './ChannelInfoDialog'
import { PeopleDialog } from './dialogs'
import { usePeopleMap } from './names'

export type ChannelTab = 'members' | 'settings'

/**
 * 「管理频道」（像 Teams）：频道成员、改频道、加人合在一个弹窗里，分「成员」「设置」两页。
 * 能管频道的人（负责人、私密频道的建立人）在成员页加人移人、在设置页改名字说明；别人叫「频道成员」，设置页只能看。
 * 点人数按钮打开成员页，点频道名打开设置页
 */
export function ChannelManageDialog({ conversation: c, canManage, tab, onTab, onClose }: {
  conversation: Conversation
  canManage: boolean
  /** 开着哪一页；null 是关着 */
  tab: ChannelTab | null
  onTab: (tab: ChannelTab) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const tabs: { key: ChannelTab; label: string }[] = [
    { key: 'members', label: t('chat.channelTabMembers', { count: c.memberIds.length }) },
    { key: 'settings', label: t('chat.channelTabSettings') },
  ]
  return (
    <Dialog
      open={tab !== null}
      title={t(canManage ? 'chat.manageChannelTitle' : 'chat.channelDialogTitle', { name: c.name ?? '' })}
      onClose={onClose}
    >
      <div className="channel-tabs" role="tablist" aria-label={t('chat.channelTabs')}>
        {tabs.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            id={`channel-tab-${x.key}`}
            aria-selected={tab === x.key}
            aria-controls={`channel-panel-${x.key}`}
            className="channel-tab"
            onClick={() => onTab(x.key)}
          >
            {x.label}
          </button>
        ))}
      </div>
      {tab === 'members' && (
        <div role="tabpanel" id="channel-panel-members" aria-labelledby="channel-tab-members">
          <MembersTab conversation={c} canManage={canManage} onClose={onClose} />
        </div>
      )}
      {tab === 'settings' && (
        <div role="tabpanel" id="channel-panel-settings" aria-labelledby="channel-tab-settings">
          {canManage ? (
            <ChannelSettingsEdit conversation={c} onClose={onClose} />
          ) : (
            <ChannelSettingsView conversation={c} onClose={onClose} />
          )}
        </div>
      )}
    </Dialog>
  )
}

/**
 * 成员页：谁在这个频道里。能管的人在私密频道和默认频道里加人、移人（标准频道是团队全员，不在这里管）。
 * 默认频道是团队全员：在这里加人就是加进团队，移人就是移出团队（先确认）。加人弹窗叠在上面，加好回到名单
 */
function MembersTab({ conversation: c, canManage, onClose }: { conversation: Conversation; canManage: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const me = useMe().data
  const people = usePeopleMap(c.teamId)
  const teamName = useTeams().data?.find((x) => x.id === c.teamId)?.name
  const remove = useRemoveChannelMember(c.id)
  const editable = canManage && (c.isPrivate || c.isDefault)
  const [adding, setAdding] = useState(false)
  // 默认频道里移人要先确认：是移出整个团队
  const [confirming, setConfirming] = useState<string | null>(null)
  const nameOf = (id: string) => people.get(id)?.displayName ?? t('chat.formerMember')
  // 自己排第一，其余按名字
  const ids = [...c.memberIds].sort((a, b) =>
    a === me?.id ? -1 : b === me?.id ? 1 : nameOf(a).localeCompare(nameOf(b)),
  )

  return (
    <>
      <div className="channel-members-head">
        <p className="dialog-text">
          {c.isDefault
            ? t('chat.channelMembersDefault')
            : c.isPrivate
              ? t('chat.channelMembersPrivate')
              : t('chat.channelMembersStandard')}
        </p>
        {editable && (
          <Button size="small" onClick={() => setAdding(true)}>
            <UserPlusIcon width={16} height={16} />
            {t('chat.addPeople')}
          </Button>
        )}
      </div>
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
      <div className="dialog-actions">
        <Button variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
      {c.teamId && <PeopleDialog teamId={c.teamId} conversation={c} open={adding} onClose={() => setAdding(false)} />}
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
    </>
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
