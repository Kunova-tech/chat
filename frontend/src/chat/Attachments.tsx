import { Fragment, useCallback, useContext, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { attachmentUrl, fileUrl, formatSize, thumbnailUrl } from '../api/files'
import type { Attachment, Message } from '../api/types'
import { desktop } from '../desktop/bridge'
import { useDownloadOf } from '../desktop/downloads'
import { FileDownload, FileDownloadNote } from '../desktop/FileDownload'
import { DownloadIcon, FileIcon } from '../ui/icons'
import { startAttachmentDrag } from './dragAttachment'
import { ImageGallery, isAudioFile, isMediaAttachment } from './imageGallery'
import { ImageViewer } from './ImageViewer'
import { IMAGE_MARK } from './inlineImages'
import { localPreview } from './localPreviews'
import { messageWithAttachment, sourceOfMessage, type MediaSource } from './mediaSource'
import { VideoPlayer } from './VideoPlayer'
import { VoicePlayer } from './VoicePlayer'
import { AudioFile } from './AudioFile'
import { RoundVideo } from './RoundVideo'
import { FileOpener, openedAs } from './openFile'

/** 文件类型的简短标记，显示在文件图标上：PDF、ZIP、DOCX… */
function extension(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot > name.length - 6 ? name.slice(dot + 1).toUpperCase() : ''
}

/** 还在上传的附件（点了发送、文件还没传完的那条消息）：本机预览地址、进度（0–1）、有没有传失败 */
export interface UploadState {
  url: string | null
  progress: number
  failed: boolean
  /** 还没轮到，在排队 */
  waiting?: boolean
}

/** 看大图里转发、编辑要知道这张图是哪条消息的：在本机的消息里找（还在发的那条找不到，只能下载） */
const sourceOf = (a: Attachment): MediaSource | undefined => {
  const m = messageWithAttachment(a.id)
  return m ? sourceOfMessage(m) : undefined
}

/** 格子的 key：自己刚发的用草稿的 key，上传中、发送中、发出去以后是同一个格子，换成服务器的图时不重画 */
const keyOf = (a: Attachment) => localPreview(a.id)?.key ?? a.id

/**
 * 消息里的附件：图片和视频按发的顺序排成一个相册（最多露 4 格，点开看大图、能翻到全部），其他文件是一张张能下载的卡片（音频文件的卡片能直接放，见 AudioFile）。
 * 正文里记了图片位置（图文穿插，见 inlineImages.ts）时，传 body 和 renderText：字和前几张图按顺序排，剩下的附件照旧排在下面。
 * uploads：还在上传的那条消息（附件的 id 是草稿的 key），图片、视频用本机预览，上面画进度，文件卡片写百分比，点不开
 */
export function AttachmentList({ attachments, body, renderText, uploads, source }: {
  /** 这些附件是哪条消息里的：有它，PDF、Word、Excel、PPT 点了在聊天里打开；没有就是下载 */
  source?: Pick<Message, 'id' | 'seq' | 'senderId' | 'createdAt'>
  attachments: Attachment[]
  body?: string
  renderText?: (text: string) => ReactNode
  uploads?: Map<string, UploadState>
}) {
  const { i18n, t } = useTranslation()
  // 正在看哪张图；inGallery：在整个会话的图片里翻（消息列表里），否则只翻这条消息里的
  // opened：点开的是哪一个（是视频就直接开始播，翻到别的视频不自己播）
  const [viewing, setViewing] = useState<{ id: string; inGallery: boolean; opened: string } | null>(null)
  const gallery = useContext(ImageGallery)
  // 最后一段字后面的图不夹在字里，排在下面（几张就是相册）
  const parts = body !== undefined && renderText && body.includes(IMAGE_MARK) ? body.replace(/￼+$/, '').split(IMAGE_MARK) : null
  if (attachments.length === 0 && !parts) return null
  const allImages = attachments.filter((a) => a.image)
  const inline = parts ? allImages.slice(0, parts.length - 1) : []
  const rest = attachments.filter((a) => !inline.includes(a))
  // 图片和视频（后端按文件头认出来的 video/*）按发的顺序放在一起，排成一个相册（像 WhatsApp）
  const media = rest.filter(isMediaAttachment)
  const voices = rest.filter((a) => !a.image && a.durationMs)
  // 圆形视频消息：画成一个圆，不进相册
  const rounds = rest.filter((a) => a.round)
  const files = rest.filter((a) => !isMediaAttachment(a) && !a.durationMs && !a.round)
  // 不在消息列表里（搜索结果、置顶卡片）时只翻这条消息里的图和视频：先是夹在字中间的，再是下面的
  const ownMedia = [...inline, ...media]
  const open = (a: Attachment) => {
    if (uploads?.has(a.id)) return
    setViewing({ id: a.id, inGallery: !!gallery?.some((g) => g.id === a.id), opened: a.id })
  }
  const imageButton = (a: Attachment, inlined: boolean) => {
    const upload = uploads?.get(a.id)
    // 自己刚发的：服务器的缩略图下载完以前，底下先垫着本机的预览（同一张图），不空着、不闪
    const local = upload ? undefined : localPreview(a.id)
    return (
      <button
        key={keyOf(a)}
        type="button"
        className={`attachment-image${inlined ? ' is-inline' : ''}`}
        data-attachment-id={a.id}
        aria-label={t('chat.openImage', { name: a.fileName })}
        aria-disabled={upload ? true : undefined}
        onClick={(e) => {
          e.stopPropagation()
          open(a)
        }}
        onDragStart={upload ? undefined : (e) => startAttachmentDrag(e, a)}
      >
        <img
          src={upload ? (upload.url ?? undefined) : a.thumbnail ? thumbnailUrl(a.id) : fileUrl(a.id)}
          alt=""
          loading="lazy"
          width={a.width ?? undefined}
          height={a.height ?? undefined}
          className={local ? 'has-local' : undefined}
          style={local ? { backgroundImage: `url("${local.url}")` } : undefined}
        />
        {upload && <UploadRing name={a.fileName} upload={upload} />}
      </button>
    )
  }
  return (
    <>
      {parts && (
        <div className="msg-inline">
          {parts.map((part, i) => (
            <Fragment key={i}>
              {part !== '' && <div className="msg-inline-text">{renderText!(part)}</div>}
              {i < inline.length && imageButton(inline[i], true)}
            </Fragment>
          ))}
        </div>
      )}
      {rest.length > 0 && (
        <AttachmentBlock voices={voices} rounds={rounds} media={media} files={files} lang={i18n.language}
          imageButton={(a) => imageButton(a, false)} onOpen={open} uploads={uploads} source={source} />
      )}
      {viewing !== null && (
        // 看图窗口里的点击不要冒到消息上（点消息会选中它）
        <span onClick={(e) => e.stopPropagation()}>
          <ImageViewer images={viewing.inGallery && gallery ? gallery : ownMedia} currentId={viewing.id} openedId={viewing.opened}
            onShow={(id) => setViewing({ ...viewing, id })} onClose={() => setViewing(null)} sourceOf={sourceOf} />
        </span>
      )}
    </>
  )
}

/** 相册里最多露出几格：再多的不画，最后一格盖上「+N」，点开在看图里接着翻 */
export const ALBUM_TILES = 4

function AttachmentBlock({ voices, rounds, media, files, lang, imageButton, onOpen, uploads, source }: {
  source?: Pick<Message, 'id' | 'seq' | 'senderId' | 'createdAt'>
  voices: Attachment[]
  rounds: Attachment[]
  media: Attachment[]
  files: Attachment[]
  lang: string
  imageButton: (a: Attachment) => ReactNode
  onOpen: (a: Attachment) => void
  uploads?: Map<string, UploadState>
}) {
  const { t } = useTranslation()
  const opener = useContext(FileOpener)
  // 一条消息里发了几首歌：一首放完接着放下一首（记着该谁放）
  const [autoPlay, setAutoPlay] = useState<string | null>(null)
  const autoPlayed = useCallback(() => setAutoPlay(null), [])
  const playable = files.filter((a) => isAudioFile(a) && !uploads?.has(a.id))
  const video = (a: Attachment, tile: boolean) => {
    const upload = uploads?.get(a.id)
    // 自己刚发的视频用本机的文件画第一帧（不用再从服务器拿，也不会先黑一下、再变高）
    const src = upload?.url ?? localPreview(a.id)?.url
    return (
      <VideoPlayer key={keyOf(a)} attachment={a} src={src ?? undefined} onOpen={() => onOpen(a)} tile={tile}
        uploading={upload && <UploadRing name={a.fileName} upload={upload} />} />
    )
  }
  const shown = media.slice(0, ALBUM_TILES)
  const more = media.length - shown.length
  return (
    <div className="attachments" onClick={(e) => e.stopPropagation()}>
      {voices.map((a) => (
        <VoicePlayer key={a.id} attachment={a} />
      ))}
      {rounds.map((a) => {
        const upload = uploads?.get(a.id)
        return (
          <RoundVideo key={keyOf(a)} attachment={a} src={(upload?.url ?? localPreview(a.id)?.url) ?? undefined}
            uploading={upload && <UploadRing name={a.fileName} upload={upload} />} />
        )
      })}
      {/* 只有一个：图片按原比例，视频照旧一个播放框 */}
      {media.length === 1 &&
        (media[0].image ? <div className="attachment-images is-single">{imageButton(media[0])}</div> : video(media[0], false))}
      {/* 两个以上：一个方格相册。2 个并排，3 个上面一大格、下面两格，4 个以上 2×2，第 4 格写「+N」 */}
      {media.length > 1 && (
        <div className="attachment-album" data-count={Math.min(media.length, ALBUM_TILES)}>
          {shown.map((a, i) => (
            <div key={keyOf(a)} className={`album-tile${more > 0 && i === shown.length - 1 ? ' has-more' : ''}`}>
              {a.image ? imageButton(a) : video(a, true)}
              {more > 0 && i === shown.length - 1 && (
                <span className="album-more">
                  <span aria-hidden="true">+{more}</span>
                  <span className="visually-hidden">{t('chat.albumMore', { count: more })}</span>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {files.map((a) => {
        const upload = uploads?.get(a.id)
        const track = playable.indexOf(a)
        if (track >= 0) {
          return (
            <AudioFile key={keyOf(a)} attachment={a} lang={lang} autoPlay={autoPlay === a.id} onAutoPlayed={autoPlayed}
              onEnded={() => setAutoPlay(playable[track + 1]?.id ?? null)} />
          )
        }
        if (!upload && opener && source && openedAs(a)) {
          // 点卡片在旁边打开，右边的小圆键才是下载
          return (
            <div key={keyOf(a)} data-attachment-id={a.id} className={`attachment-file is-openable${opener.openId === a.id ? ' is-open' : ''}`}>
              <button type="button" className="attachment-file-open" aria-label={t('files.open', { name: a.fileName })} title={a.fileName}
                onClick={() => opener.open(a, { messageId: source.id, seq: source.seq, senderId: source.senderId, sentAt: source.createdAt })}>
                <FileFace file={a} lang={lang} />
              </button>
              <FileDownload url={attachmentUrl(a)} name={a.fileName} className="attachment-file-get" />
            </div>
          )
        }
        if (!upload) return <DownloadCard key={keyOf(a)} file={a} lang={lang} />
        return (
          <a key={keyOf(a)} className="attachment-file is-uploading">
            <FileFace file={a} lang={lang} />
            <span className={`attachment-file-progress${upload.failed ? ' is-failed' : ''}`} role="progressbar"
              aria-label={a.fileName} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent(upload)}>
              {upload.failed ? '!' : upload.waiting ? t('chat.uploadWaitingShort') : `${percent(upload)}%`}
            </span>
          </a>
        )
      })}
    </div>
  )
}

/**
 * 在聊天里打不开的文件（zip 这些）：点整张卡片就是下载。
 * 桌面版里正在下的只有右边的圆键能点（取消），下好了点哪里都是在文件夹里选中它
 */
function DownloadCard({ file, lang }: { file: Attachment; lang: string }) {
  const { t } = useTranslation()
  const url = fileUrl(file.id, true)
  const download = useDownloadOf(url)
  if (!download) {
    return (
      <a data-attachment-id={file.id} className="attachment-file" href={url} download={file.fileName} title={t('chat.download')}>
        <FileFace file={file} lang={lang} />
        <DownloadIcon className="attachment-file-download" />
      </a>
    )
  }
  const saved = download.state === 'done' && !download.missing
  return (
    <div data-attachment-id={file.id} className="attachment-file is-openable">
      {saved ? (
        <button type="button" className="attachment-file-open" title={t('downloads.show')} onClick={() => desktop?.showDownload?.(download.id)}>
          <FileFace file={file} lang={lang} />
        </button>
      ) : (
        <span className="attachment-file-open is-still">
          <FileFace file={file} lang={lang} />
        </span>
      )}
      <FileDownload url={url} name={file.fileName} className="attachment-file-get" />
    </div>
  )
}

/** 文件卡片左边：图标、名字、多大（桌面版还有下了多少、已下载） */
function FileFace({ file, lang }: { file: Attachment; lang: string }) {
  const { t } = useTranslation()
  const download = useDownloadOf(attachmentUrl(file))
  return (
    <>
      <span className="attachment-file-icon" aria-hidden="true">
        <FileIcon width={26} height={26} />
        <span className="attachment-file-ext">{extension(file.fileName)}</span>
      </span>
      <span className="attachment-file-text">
        <span className="attachment-file-name">{file.fileName}</span>
        <span className="attachment-file-size">
          <FileDownloadNote download={download} lang={lang}
            size={formatSize(file.size, lang) + ((file.version ?? 1) > 1 ? ` · ${t('drive.versions.number', { n: file.version })}` : '')} />
        </span>
      </span>
    </>
  )
}

const percent = (upload: UploadState) => Math.round(Math.min(1, Math.max(0, upload.progress)) * 100)

/** 图片、视频上面的上传进度：半透明的底，中间一圈进度和百分比；没传上是一个「!」 */
function UploadRing({ name, upload }: { name: string; upload: UploadState }) {
  const { t } = useTranslation()
  const value = percent(upload)
  return (
    <span className={`upload-ring${upload.failed ? ' is-failed' : ''}`} role="progressbar"
      aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
      aria-valuetext={upload.failed ? undefined : upload.waiting ? t('chat.uploadWaiting') : t('chat.uploading', { percent: value })}>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle className="upload-ring-track" cx="20" cy="20" r="17" />
        {!upload.failed && (
          <circle className="upload-ring-bar" cx="20" cy="20" r="17" pathLength={100} strokeDasharray={`${value} 100`} />
        )}
      </svg>
      <span className="upload-ring-text" aria-hidden="true">{upload.failed ? '!' : upload.waiting ? '···' : `${value}%`}</span>
    </span>
  )
}
