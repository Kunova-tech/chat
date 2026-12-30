import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { driveContentUrl, useDriveExtras, type DriveItem, type DriveRole } from '../../api/drive'
import type { ConvoMenuItem } from '../../chat/ConvoMenu'
import {
  ArrowUpRightIcon,
  CommentIcon,
  DownloadIcon,
  EyeIcon,
  HistoryIcon,
  PencilIcon,
  SendIcon,
  StarIcon,
  TrashIcon,
  UsersIcon,
} from '../../ui/icons'
import { driveFilePath, openApart, opensApart } from '../apart'
import type { PreviewPanel } from './DrivePreview'

/** 打开着的弹窗：一项或几项（多选时）上要做的事 */
export type Pending =
  | { kind: 'share' | 'rename'; item: DriveItem }
  | { kind: 'send' | 'move' | 'delete'; items: DriveItem[] }
  | { kind: 'newFolder' }
  | null

/** 我对一项能做什么（个人网盘按权限；频道文件库：成员都能改、移动，删别人传的要团队负责人） */
export function permissions(item: DriveItem, role: DriveRole, meId: string | undefined) {
  const owner = role === 'owner'
  const canEdit = owner || role === 'editor'
  const channel = !!item.channelId
  return {
    share: owner && !channel,
    rename: canEdit,
    move: channel ? canEdit : owner,
    remove: channel ? owner || (canEdit && item.createdBy === meId) : canEdit,
  }
}

export const download = (item: DriveItem) => {
  const a = document.createElement('a')
  a.href = driveContentUrl(item.id, true)
  a.download = item.name
  a.click()
}

/**
 * 一项的「更多」菜单：打开看、版本历史、评论、收藏、分享、发到聊天、下载、改名、移动、删除，按我对它的权限。
 * onPreview 的第二个参数是打开预览时右边先显示什么（ADR-0029）
 */
export function useItemActions(
  role: DriveRole,
  meId: string | undefined,
  setPending: (p: Pending) => void,
  onPreview?: (item: DriveItem, panel?: PreviewPanel) => void,
) {
  const { t } = useTranslation()
  const { star } = useDriveExtras()
  return (item: DriveItem): ConvoMenuItem[] => {
    const can = permissions(item, role, meId)
    const items: ConvoMenuItem[] = []
    if (!item.folder && item.preview && onPreview) {
      items.push({ key: 'preview', label: t('drive.open'), icon: <EyeIcon />, onSelect: () => onPreview(item) })
    }
    if (!item.folder && onPreview) {
      items.push({ key: 'versions', label: t('drive.versions.title'), icon: <HistoryIcon />, onSelect: () => onPreview(item, 'versions') })
      items.push({ key: 'comments', label: t('drive.comments.title'), icon: <CommentIcon />, onSelect: () => onPreview(item, 'comments') })
    }
    items.push({
      key: 'star',
      label: t(item.starred ? 'drive.unstar' : 'drive.star'),
      icon: <StarIcon />,
      onSelect: () => star.mutate({ id: item.id, on: !item.starred }),
    })
    if (can.share) items.push({ key: 'share', label: t('drive.share'), icon: <UsersIcon />, onSelect: () => setPending({ kind: 'share', item }) })
    if (!item.folder) {
      items.push({ key: 'send', label: t('drive.sendToChat'), icon: <SendIcon />, onSelect: () => setPending({ kind: 'send', items: [item] }) })
      items.push({ key: 'download', label: t('files.download'), icon: <DownloadIcon />, onSelect: () => download(item) })
    }
    if (can.rename) items.push({ key: 'rename', label: t('drive.rename'), icon: <PencilIcon />, separated: true, onSelect: () => setPending({ kind: 'rename', item }) })
    if (can.move) items.push({ key: 'move', label: t('drive.move'), icon: <ArrowUpRightIcon />, onSelect: () => setPending({ kind: 'move', items: [item] }) })
    if (can.remove) items.push({ key: 'delete', label: t('drive.delete'), icon: <TrashIcon />, danger: true, onSelect: () => setPending({ kind: 'delete', items: [item] }) })
    return items
  }
}

/**
 * 预览开着哪个文件、右边先显示什么。能预览的文件在同一处的能预览的文件里左右切换；
 * 不能预览的（只看版本历史、评论）单独打开。all 是现在列表里的（传了新版本后拿到的是新的）。
 * 电脑上的表格、文档、PDF 不在这一页开，开成新的标签页、窗口（ADR-0043）
 */
export function usePreviewer(previewable: DriveItem[], all: DriveItem[]) {
  const [state, setState] = useState<{ id: string; panel: PreviewPanel } | null>(null)
  const item = state ? (all.find((i) => i.id === state.id) ?? previewable.find((i) => i.id === state.id)) : undefined
  const list = item && !item.preview ? [item] : previewable
  const index = item ? list.findIndex((i) => i.id === item.id) : -1
  return {
    open: (target: DriveItem, panel: PreviewPanel = null) => {
      if (target.preview && opensApart(target)) openApart(driveFilePath(target.id, panel))
      else setState({ id: target.id, panel })
    },
    close: () => setState(null),
    view:
      state && index >= 0
        ? { items: list, index, panel: state.panel, onIndex: (i: number) => setState({ id: list[i].id, panel: state.panel }) }
        : null,
  }
}
