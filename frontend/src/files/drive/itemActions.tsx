import { useTranslation } from 'react-i18next'
import { driveContentUrl, type DriveItem, type DriveRole } from '../../api/drive'
import type { ConvoMenuItem } from '../../chat/ConvoMenu'
import { ArrowUpRightIcon, DownloadIcon, EyeIcon, PencilIcon, SendIcon, TrashIcon, UsersIcon } from '../../ui/icons'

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

/** 一项的「更多」菜单：打开看、分享、发到聊天、下载、改名、移动、删除，按我对它的权限 */
export function useItemActions(role: DriveRole, meId: string | undefined, setPending: (p: Pending) => void, onPreview?: (item: DriveItem) => void) {
  const { t } = useTranslation()
  return (item: DriveItem): ConvoMenuItem[] => {
    const can = permissions(item, role, meId)
    const items: ConvoMenuItem[] = []
    if (!item.folder && item.preview && onPreview) {
      items.push({ key: 'preview', label: t('drive.open'), icon: <EyeIcon />, onSelect: () => onPreview(item) })
    }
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
