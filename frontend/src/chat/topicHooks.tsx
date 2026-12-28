import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { updateChannel, upsertConversation } from '../api/conversations'
import type { Conversation } from '../api/types'
import { LockIcon, PencilIcon, TrashIcon, UsersIcon } from '../ui/icons'
import type { ConvoMenuItem } from './ConvoMenu'
import { isSubtopic } from './listRules'
import { DeleteTopicDialog, TopicDialog } from './topics'
import { WorkgroupMembersDialog } from './workgroups'

// 话题用的两个 hook（和 topics.tsx 的组件分开放，开发时热更新才正常）

/** 这个话题用哪一套文字：工作组、子话题、话题 */
export const topicWords = (topic: Conversation) =>
  topic.workgroup ? ('workgroups' as const) : isSubtopic(topic) ? ('subtopics' as const) : ('topics' as const)

/**
 * 话题的管理菜单项（左栏话题那一行的 ⋯、话题顶部的 ⋯ 共用）：编辑、关闭 / 重新打开、删除。
 * 不能管的人没有这些项。工作组还多一项「工作组成员」（谁都能看名单，频道主在里面加人移人）。
 * dialogs 要放进页面里（编辑、删除、成员的弹窗）
 */
export function useTopicActions(topic: Conversation | undefined, parent: Conversation | undefined, canManage: boolean) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [dialog, setDialog] = useState<'edit' | 'delete' | 'members' | null>(null)
  if (!topic || (!canManage && !topic.workgroup)) return { items: [] as ConvoMenuItem[], dialogs: null as ReactNode }
  const ns = topicWords(topic)
  const toggleClosed = () =>
    void updateChannel(topic.id, { closed: !topic.closed })
      .then((updated) => upsertConversation(client, updated))
      .catch(() => undefined)
  const members: ConvoMenuItem[] = topic.workgroup
    ? [{ key: 'workgroup-members', label: t('workgroups.members'), icon: <UsersIcon />, separated: true, onSelect: () => setDialog('members') }]
    : []
  const manageItems: ConvoMenuItem[] = canManage
    ? [
        { key: 'topic-edit', label: t(`${ns}.edit`), icon: <PencilIcon />, separated: !topic.workgroup, onSelect: () => setDialog('edit') },
        {
          key: 'topic-close',
          label: topic.closed ? t(`${ns}.reopen`) : t(`${ns}.close`),
          icon: <LockIcon />,
          onSelect: toggleClosed,
        },
        { key: 'topic-delete', label: t(`${ns}.delete`), icon: <TrashIcon />, danger: true, onSelect: () => setDialog('delete') },
      ]
    : []
  const items: ConvoMenuItem[] = [...members, ...manageItems]
  const dialogs = (
    <>
      {canManage && parent && <TopicDialog channel={parent} topic={topic} open={dialog === 'edit'} onClose={() => setDialog(null)} />}
      {canManage && <DeleteTopicDialog topic={topic} open={dialog === 'delete'} onClose={() => setDialog(null)} />}
      {topic.workgroup && (
        <WorkgroupMembersDialog
          workgroup={topic}
          channel={parent}
          canManage={canManage}
          open={dialog === 'members'}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
  return { items, dialogs }
}

const COLLAPSED_KEY = 'chat.collapsedTopics'

function readCollapsed(): string[] {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY)
    const list: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** 左栏里收起了话题的频道、收起了子话题的话题和工作组（这台设备记住，默认展开） */
export function useCollapsedTopics() {
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsed)
  const toggle = (channelId: string) =>
    setCollapsed((list) => {
      const next = list.includes(channelId) ? list.filter((id) => id !== channelId) : [...list, channelId]
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next))
      } catch {
        // 存不了（隐私模式）就只在这次打开时记住
      }
      return next
    })
  return { isCollapsed: (channelId: string) => collapsed.includes(channelId), toggle }
}
