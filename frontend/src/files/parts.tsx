import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { driveContentUrl, driveThumbnailUrl, type DriveItem } from '../api/drive'
import type { CenterFile } from '../api/fileCenter'
import { NotesAvatar } from '../chat/ConversationAvatar'
import { MenuImage } from '../chat/MenuImage'
import { PersonAvatar } from '../chat/PersonAvatar'
import { HashIcon, PlayIcon } from '../ui/icons'
import { BADGE_TEXT, fileBadge } from './fileKind'
import type { Where } from './useWhere'

/** 文件类型的小方块：PDF 红、Word 蓝、Excel 绿…，上面写几个字母 */
export function FileBadgeIcon({ file, size }: { file: Pick<CenterFile, 'mimeType' | 'fileName'>; size?: 'lg' }) {
  const badge = fileBadge(file.mimeType, file.fileName)
  // 认不出是哪一类的，写它自己的扩展名（APK、HEIC），比「FILE」有用
  const ext = badge === 'file' ? (/\.([a-z0-9]{1,4})$/i.exec(file.fileName)?.[1].toUpperCase() ?? null) : null
  return (
    <span className={`file-badge file-badge-${badge}${size ? ` file-badge-${size}` : ''}`} aria-hidden="true">
      {ext ?? BADGE_TEXT[badge]}
    </span>
  )
}

/**
 * 文件前面的图：图片是缩略图，视频是第一帧加播放标记，别的文件是彩色小方块。
 * 图片、视频打不开（格式浏览器不认、文件坏了）也退回小方块。
 * 图片上点鼠标右键能直接复制、下载原图
 */
export function FileArt({ file, content, download, thumb, size, cover = false }: {
  file: { fileName: string; mimeType: string; image: boolean; thumbnail: boolean }
  /** 原文件地址 */
  content: string
  /** 下载原文件的地址 */
  download: string
  /** 缩略图地址（file.thumbnail 为 true 时才用） */
  thumb: string
  size?: 'lg'
  /** 填满外面的格子（相册），不是固定大小的小方块 */
  cover?: boolean
}) {
  const [broken, setBroken] = useState(false)
  const video = file.mimeType.startsWith('video/')
  if (broken || (!file.image && !video)) {
    return cover ? (
      <span className="file-art file-art-cover file-art-badge">
        <FileBadgeIcon file={file} size="lg" />
      </span>
    ) : (
      <FileBadgeIcon file={file} size={size} />
    )
  }
  const cls = `file-art${cover ? ' file-art-cover' : size ? ` file-art-${size}` : ''}${video ? ' file-art-video' : ''}`
  return (
    <span className={cls} aria-hidden="true">
      {/* 视频有服务器截的封面就用图，不再开 video 读开头 */}
      {video && !file.thumbnail ? (
        <LazyVideo src={content} onError={() => setBroken(true)} />
      ) : (
        <MenuImage
          picture={file.image ? { src: content, download } : null}
          src={file.thumbnail ? thumb : content}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
        />
      )}
      {video && (
        <span className="file-art-play">
          <PlayIcon />
        </span>
      )}
    </span>
  )
}

/** 网盘、频道文件里的一项（不是文件夹） */
export function DriveArt({ item, size, cover }: { item: DriveItem; size?: 'lg'; cover?: boolean }) {
  return (
    <FileArt
      file={{ fileName: item.name, mimeType: item.mimeType ?? '', image: item.image, thumbnail: item.thumbnail }}
      content={driveContentUrl(item.id)}
      download={driveContentUrl(item.id, true)}
      thumb={driveThumbnailUrl(item.id)}
      size={size}
      cover={cover}
    />
  )
}

/** 视频的第一帧：滚到看得见才去拿（每个视频要发一次请求），只拿开头一点 */
function LazyVideo({ src, onError }: { src: string; onError: () => void }) {
  const box = useRef<HTMLSpanElement>(null)
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = box.current
    if (seen || !el) return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true)
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  return (
    <span ref={box} className="file-art-frame">
      {seen && <video src={`${src}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} onError={onError} />}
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
        <PersonAvatar name={where.peer?.displayName ?? where.label} userId={where.peer?.id} size={22} src={where.peer?.avatarUrl} />
      )}
      <span className="name-clip">{where.label}</span>
    </span>
  )
}
