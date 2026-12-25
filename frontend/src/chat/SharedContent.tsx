import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { conversationPath } from '../api/conversations'
import { fileUrl, formatSize, playUrl, thumbnailUrl } from '../api/files'
import type { Attachment, Conversation } from '../api/types'
import { FileIcon, LinkIcon, PlayIcon } from '../ui/icons'
import { SaveToDrive } from '../files/drive/SaveToDrive'
import { EmojiText } from './EmojiImg'
import { ImageViewer } from './ImageViewer'
import { ChatPeople, isVideoAttachment } from './imageGallery'
import { filePicture } from './imageMenu'
import { messageWithAttachment, type MediaSource } from './mediaSource'
import { MenuImage } from './MenuImage'
import { useSharedFiles, useSharedLinks, type SharedFile, type SharedKind } from './detailsPanelState'
import { displayName, type MemberMap } from './names'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'

type Section = 'media' | 'files' | 'links'
const SECTIONS: Section[] = ['media', 'files', 'links']

/**
 * 会话的「文件」分页：上面一排「媒体 / 文件 / 链接」。私聊、小群、频道、话题都一样；
 * 电脑上在会话头部的「文件」分页里，手机上从 ⋯ 菜单的「媒体、文件和链接」进来（整页）。
 * 媒体：图片和视频排成方格，点了整屏看，左右翻（像相册）；文件：一行一个，点了跳到那条消息；
 * 链接：消息里发过的网址，点网址在新窗口打开，点这一行别的地方跳到那条消息
 */
export function SharedContent({ conversation: c, members }: { conversation: Conversation; members: MemberMap }) {
  const { t } = useTranslation()
  const [section, setSection] = useState<Section>('media')
  const meId = useMe().data?.id
  const people = useMemo(() => (meId ? { members, meId } : null), [members, meId])
  return (
    <ChatPeople value={people}>
    <div className="shared">
      <div className="shared-switch" role="tablist" aria-label={t('shared.label')}>
        {SECTIONS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={section === key}
            className={`shared-switch-item${section === key ? ' is-current' : ''}`}
            onClick={() => setSection(key)}
          >
            {t(`shared.${key}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={t(`shared.${section}`)}>
        {section === 'media' && <MediaGrid conversation={c} />}
        {section === 'files' && <FileRows conversation={c} members={members} kind="files" />}
        {section === 'links' && <LinkRows conversation={c} members={members} />}
      </div>
    </div>
    </ChatPeople>
  )
}

/** 回到「消息」并跳到那一条 */
function useJump(c: Conversation) {
  const navigate = useNavigate()
  return (messageId: string, seq: number) => navigate(`${conversationPath(c)}?m=${messageId}&seq=${seq}`)
}

const asAttachment = (f: SharedFile): Attachment => ({
  id: f.id,
  fileName: f.fileName,
  mimeType: f.mimeType,
  size: f.size,
  width: f.width ?? null,
  height: f.height ?? null,
  image: f.image,
  thumbnail: f.thumbnail,
  videoMs: f.videoMs ?? null,
})

export function MediaGrid({ conversation: c }: { conversation: Conversation }) {
  const { t } = useTranslation()
  const files = useSharedFiles(c.id, true, 'media')
  const [viewing, setViewing] = useState<{ id: string; opened: string } | null>(null)
  const list = useMemo(() => files.data?.pages.flatMap((p) => p.files) ?? [], [files.data])
  // 看图时按聊天里的顺序翻（旧的在前，往左滑是更新的），和在聊天里点开一样
  const album = useMemo(() => list.map(asAttachment).reverse(), [list])
  // 看大图里的「转发」「编辑」：这张是哪条消息的（列表里带着消息 id）；本机拉到过那条消息时，编辑完能引用它
  const sourceOf = (a: Attachment): MediaSource | undefined => {
    const f = list.find((x) => x.id === a.id)
    return f && {
      conversationId: c.id, messageId: f.messageId, seq: f.seq, senderId: f.senderId, createdAt: f.createdAt,
      message: messageWithAttachment(a.id),
    }
  }
  if (files.isPending) return null
  if (list.length === 0) return <p className="convo-tab-empty">{t('shared.noMedia')}</p>
  return (
    <>
      <ul className="shared-grid">
        {list.map((f) => {
          const video = isVideoAttachment(asAttachment(f))
          return (
            <li key={f.id}>
              <button
                type="button"
                className="shared-tile"
                aria-label={t(video ? 'chat.openVideo' : 'chat.openImage', { name: f.fileName })}
                onClick={() => setViewing({ id: f.id, opened: f.id })}
              >
                {video ? <VideoThumb file={f} /> : <MenuImage picture={filePicture(f.id)} src={f.thumbnail ? thumbnailUrl(f.id) : fileUrl(f.id)} loading="lazy" />}
              </button>
            </li>
          )
        })}
      </ul>
      {files.hasNextPage && (
        <button type="button" className="btn btn-quiet convo-tab-more" disabled={files.isFetchingNextPage} onClick={() => void files.fetchNextPage()}>
          {t('shared.moreMedia')}
        </button>
      )}
      {viewing && (
        <ImageViewer
          images={album}
          currentId={viewing.id}
          openedId={viewing.opened}
          onShow={(id) => {
            setViewing({ ...viewing, id })
            // 翻到最旧的几个了：接着拿更早的一页，能一直往回翻
            if (album.findIndex((a) => a.id === id) < 3 && files.hasNextPage && !files.isFetchingNextPage) void files.fetchNextPage()
          }}
          onClose={() => setViewing(null)}
          sourceOf={sourceOf}
        />
      )}
    </>
  )
}

/** 方格里的视频：服务器截了封面就用封面图和量好的时长；老视频用 video 画第一帧。角上播放标记和时长 */
function VideoThumb({ file }: { file: SharedFile }) {
  const [duration, setDuration] = useState(0)
  if (file.thumbnail) {
    const ms = file.videoMs ?? 0
    return (
      <>
        <img src={`/api/files/${file.id}/thumbnail`} alt="" loading="lazy" />
        <span className="shared-tile-video" aria-hidden="true">
          <PlayIcon />
          {ms > 0 && formatClock(ms)}
        </span>
      </>
    )
  }
  return (
    <>
      <video
        src={`${playUrl(file.id)}#t=0.1`}
        muted
        playsInline
        preload="metadata"
        tabIndex={-1}
        aria-hidden="true"
        onLoadedMetadata={(e) => {
          fixInfiniteDuration(e.currentTarget)
          const d = e.currentTarget.duration
          if (Number.isFinite(d)) setDuration(d)
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d)) setDuration(d)
        }}
      />
      <span className="shared-tile-video" aria-hidden="true">
        <PlayIcon />
        {duration > 0 && formatClock(duration * 1000)}
      </span>
    </>
  )
}

export function FileRows({ conversation: c, members, kind }: { conversation: Conversation; members: MemberMap; kind: SharedKind }) {
  const { t, i18n } = useTranslation()
  const files = useSharedFiles(c.id, true, kind)
  const jump = useJump(c)
  const list = files.data?.pages.flatMap((p) => p.files) ?? []
  if (files.isPending) return null
  if (list.length === 0) return <p className="convo-tab-empty">{t('details.noFiles')}</p>
  return (
    <>
      <ul className="convo-tab-list">
        {list.map((f) => (
          <li key={f.id} className={c.type === 'channel' && !c.parentId ? 'convo-tab-saveable' : undefined}>
            {c.type === 'channel' && !c.parentId && <SaveToDrive attachmentId={f.id} name={f.fileName} channelId={c.id} />}
            <button type="button" className="convo-tab-row" onClick={() => jump(f.messageId, f.seq)}>
              {f.thumbnail ? (
                <MenuImage picture={f.image ? filePicture(f.id) : null} className="convo-tab-thumb" src={thumbnailUrl(f.id)} loading="lazy" />
              ) : (
                <span className="convo-tab-icon">
                  <FileIcon />
                </span>
              )}
              <span className="convo-tab-text">
                <span className="name-clip" title={f.fileName}>{f.fileName}</span>
                <span className="convo-tab-meta">
                  {displayName(members, f.senderId, t)} · {new Date(f.createdAt).toLocaleDateString(i18n.language)} ·{' '}
                  {formatSize(f.size, i18n.language)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {files.hasNextPage && (
        <button type="button" className="btn btn-quiet convo-tab-more" disabled={files.isFetchingNextPage} onClick={() => void files.fetchNextPage()}>
          {t('details.moreFiles')}
        </button>
      )}
    </>
  )
}

/** 网址太长时只显示主机名和路径开头；鼠标停上去看全文 */
function shortUrl(url: string) {
  try {
    const u = new URL(url)
    const rest = `${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}`
    return { host: u.host, rest }
  } catch {
    return { host: url, rest: '' }
  }
}

export function LinkRows({ conversation: c, members }: { conversation: Conversation; members: MemberMap }) {
  const { t, i18n } = useTranslation()
  const links = useSharedLinks(c.id)
  const jump = useJump(c)
  const list = links.data?.pages.flatMap((p) => p.links) ?? []
  if (links.isPending) return null
  if (list.length === 0) return <p className="convo-tab-empty">{t('shared.noLinks')}</p>
  return (
    <>
      <ul className="convo-tab-list">
        {list.map((l, i) => {
          const { host, rest } = shortUrl(l.url)
          return (
            <li key={`${l.messageId}:${i}`} className="shared-link">
              <span className="convo-tab-icon">
                <LinkIcon />
              </span>
              <span className="convo-tab-text">
                <a className="shared-link-url name-clip" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
                  <strong>{host}</strong>
                  {rest}
                </a>
                <button type="button" className="shared-link-jump" onClick={() => jump(l.messageId, l.seq)}
                  aria-label={t('shared.jumpTo', { name: displayName(members, l.senderId, t) })}>
                  <span className="convo-tab-meta">
                    {displayName(members, l.senderId, t)} · {new Date(l.createdAt).toLocaleDateString(i18n.language)}
                  </span>
                  {l.excerpt && l.excerpt !== l.url && (
                    <span className="convo-tab-excerpt">
                      <EmojiText text={l.excerpt} />
                    </span>
                  )}
                </button>
              </span>
            </li>
          )
        })}
      </ul>
      {links.hasNextPage && (
        <button type="button" className="btn btn-quiet convo-tab-more" disabled={links.isFetchingNextPage} onClick={() => void links.fetchNextPage()}>
          {t('shared.moreLinks')}
        </button>
      )}
    </>
  )
}
