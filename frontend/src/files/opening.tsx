import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { conversationPath } from '../api/conversations'
import type { CenterFile } from '../api/fileCenter'
import { fileUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { ImageViewer } from '../chat/ImageViewer'

export const isMediaFile = (f: CenterFile) => f.image || f.mimeType.startsWith('video/')

const asAttachment = (f: CenterFile): Attachment => ({
  id: f.id,
  fileName: f.fileName,
  mimeType: f.mimeType,
  size: f.size,
  width: f.width ?? null,
  height: f.height ?? null,
  image: f.image,
  thumbnail: f.thumbnail,
})

/** 跳到聊天里的那条消息 */
export function useJumpToMessage() {
  const navigate = useNavigate()
  return (f: CenterFile) =>
    navigate(`${conversationPath({ id: f.conversationId, teamId: f.teamId ?? null })}?m=${f.messageId}&seq=${f.seq}`)
}

/**
 * 打开文件：图片和视频整屏看（左右翻这一页里的图片和视频，旧的在左），别的文件下载（服务器只让图片视频在页面里显示）。
 * 返回打开的按钮和看图的框
 */
export function useFileOpener(files: CenterFile[]) {
  const [viewing, setViewing] = useState<{ id: string; opened: string } | null>(null)
  const album = useMemo(() => files.filter(isMediaFile).map(asAttachment).reverse(), [files])
  // 普通函数（不是组件）：每次渲染不会换成新的组件类型，按钮不会重新挂载、丢焦点
  const opener = (file: CenterFile, className: string, label: string, children: ReactNode) =>
    isMediaFile(file) ? (
      <button type="button" className={className} aria-label={label} onClick={() => setViewing({ id: file.id, opened: file.id })}>
        {children}
      </button>
    ) : (
      <a className={className} href={fileUrl(file.id, true)} download={file.fileName} aria-label={label}>
        {children}
      </a>
    )
  const viewer = viewing && (
    <ImageViewer
      images={album}
      currentId={viewing.id}
      openedId={viewing.opened}
      onShow={(id) => setViewing({ ...viewing, id })}
      onClose={() => setViewing(null)}
    />
  )
  return { opener, viewer }
}
