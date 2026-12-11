import { useTranslation } from 'react-i18next'
import type { CenterFile } from '../api/fileCenter'
import { NotesAvatar } from '../chat/ConversationAvatar'
import { Avatar } from '../ui/Avatar'
import { HashIcon } from '../ui/icons'
import { BADGE_TEXT, fileBadge } from './fileKind'
import type { Where } from './useWhere'

/** 文件类型的小方块：PDF 红、Word 蓝、Excel 绿…，上面写几个字母 */
export function FileBadgeIcon({ file, size }: { file: Pick<CenterFile, 'mimeType' | 'fileName'>; size?: 'lg' }) {
  const badge = fileBadge(file.mimeType, file.fileName)
  return (
    <span className={`file-badge file-badge-${badge}${size ? ` file-badge-${size}` : ''}`} aria-hidden="true">
      {BADGE_TEXT[badge]}
    </span>
  )
}

/** 「发在」：私聊是对方的头像和名字，小群是群名，频道是 # 加「频道 · 团队」 */
export function WhereLabel({ where }: { where: Where | null }) {
  const { t } = useTranslation()
  if (!where) return <span className="files-where">{t('files.someChat')}</span>
  return (
    <span className="files-where">
      {where.kind === 'channel' ? (
        <span className="files-where-hash" aria-hidden="true">
          <HashIcon />
        </span>
      ) : where.kind === 'self' ? (
        <NotesAvatar size={22} />
      ) : (
        <Avatar name={where.peer?.displayName ?? where.label} seed={where.peer?.id} size={22} src={where.peer?.avatarUrl} />
      )}
      <span className="name-clip">{where.label}</span>
    </span>
  )
}
