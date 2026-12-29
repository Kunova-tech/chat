import type { TFunction } from 'i18next'
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { conversationPath } from '../api/conversations'
import { attachmentUrl, fileUrl, formatSize, playUrl, thumbnailUrl } from '../api/files'
import type { Attachment, Conversation } from '../api/types'
import { ChatIcon, ChevronDownIcon, DownloadIcon, FileIcon, LinkIcon, PlayIcon, SearchIcon, TrashIcon } from '../ui/icons'
import { ListEmpty } from '../ui/ListEmpty'
import { SelectMenu } from '../ui/SelectMenu'
import { FileBadgeIcon } from '../files/parts'
import '../styles/files.css'
import { SaveToDrive } from '../files/drive/SaveToDrive'
import { DeleteSharedDialog } from './DeleteMessageDialog'
import { EmojiText } from './EmojiImg'
import { ImageViewer } from './ImageViewer'
import { ChatPeople, isAudioFile, isVideoAttachment } from './imageGallery'
import { filePicture } from './imageMenu'
import { messageWithAttachment, type MediaSource } from './mediaSource'
import { MenuImage } from './MenuImage'
import { GoogleBadge } from './GoogleBadge'
import { googleKind } from './googleFile'
import { FileOpener, openedAs } from './openFile'
import { PdfViewer } from './PdfViewer'
import { NO_FILTER, useSharedFiles, useSharedLinks, type SharedFile, type SharedFilter } from './detailsPanelState'
import { time } from './messageFormat'
import { displayName, type MemberMap } from './names'
import { useAudioFile } from './useAudioFile'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'

type Section = 'media' | 'files' | 'links'
const SECTIONS: Section[] = ['media', 'files', 'links']

/**
 * 会话的「文件」分页：上面一排「媒体 / 文件 / 链接」。私聊、小群、频道、话题都一样；
 * 电脑上在会话头部的「文件」分页里，手机上从 ⋯ 菜单的「媒体、文件和链接」进来（整页）。
 * 三种都按天分组，写谁发的、几点，能按发送人筛选、换顺序（换了分类筛选还在）。
 * 媒体：点了整屏看，左右翻（像相册）；文件：一行一个，点了打开，能按名字找（见 FileRows）；
 * 链接：消息里发过的网址，点网址在新窗口打开，点这一行别的地方跳到那条消息
 */
export function SharedContent({ conversation: c, members }: { conversation: Conversation; members: MemberMap }) {
  const { t } = useTranslation()
  const [section, setSection] = useState<Section>('media')
  const meId = useMe().data?.id
  const people = useMemo(() => (meId ? { members, meId } : null), [members, meId])
  const [filter, setFilter] = useState(NO_FILTER)
  const mediaCount = useSharedFiles(c.id, true, 'media').data?.pages[0]?.total
  const total = useSummary(c.id, section)?.total
  const count = (key: Section) => (key === 'media' ? mediaCount : key === section ? total : null)
  return (
    <ChatPeople value={people}>
    <div className="shared">
      <div className="shared-bar">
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
              {!!count(key) && <span className="shared-switch-count">{count(key)}</span>}
            </button>
          ))}
        </div>
        <SharedFilters conversation={c} members={members} section={section} value={filter} onChange={setFilter} />
      </div>
      <div role="tabpanel" aria-label={t(`shared.${section}`)}>
        <SectionList conversation={c} members={members} section={section} filter={filter} />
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
  version: f.version,
})

interface ListProps {
  conversation: Conversation
  members: MemberMap
  filter: SharedFilter
}

function SectionList({ section, ...props }: ListProps & { section: Section }) {
  if (section === 'media') return <MediaGrid {...props} />
  return section === 'files' ? <FileRows {...props} /> : <LinkCards {...props} />
}

/** 手机资料页里的一种：筛选一排，下面是内容 */
export function SharedSection({ conversation: c, members, section }: { conversation: Conversation; members: MemberMap; section: Section }) {
  const [filter, setFilter] = useState(NO_FILTER)
  return (
    <>
      <SharedFilters conversation={c} members={members} section={section} value={filter} onChange={setFilter} />
      <SectionList conversation={c} members={members} section={section} filter={filter} />
    </>
  )
}

/** 这一种不筛选时的第一页：一共几个、谁发过 */
function useSummary(conversationId: string, section: Section) {
  const files = useSharedFiles(conversationId, section !== 'links', section === 'files' ? 'files' : 'media')
  const links = useSharedLinks(conversationId, section === 'links')
  return section === 'links' ? links.data?.pages[0] : files.data?.pages[0]
}

const senderName = (members: MemberMap, id: string, meId: string | undefined, t: TFunction) =>
  id === meId ? t('shared.you') : displayName(members, id, t)

/** 按文件名找：打字停一下再查，不是每个字都发请求 */
function FileSearch({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState(value)
  useEffect(() => {
    const q = typed.trim()
    if (q === value) return
    const timer = setTimeout(() => onChange(q), 250)
    return () => clearTimeout(timer)
  }, [typed, value, onChange])
  return (
    <label className="files-filter shared-search">
      <SearchIcon />
      <input type="search" value={typed} placeholder={t('shared.findFile')} aria-label={t('shared.findFile')} onChange={(e) => setTyped(e.target.value)} />
    </label>
  )
}

/** 「发送人：所有人」「新的在前」两个下拉（「文件」前面多一个按名字找）。名单是这一种谁发过；一个都没有时不出现 */
function SharedFilters({ conversation: c, members, section, value, onChange }: {
  conversation: Conversation
  members: MemberMap
  section: Section
  value: SharedFilter
  onChange: (value: SharedFilter) => void
}) {
  const { t } = useTranslation()
  const meId = useMe().data?.id
  const found = useSummary(c.id, section)?.senders ?? []
  if (found.length === 0) return null
  // 从别的分类带过来的人在这一种里没发过：名单里也要有他，看得出现在筛的是谁
  const senders = value.sender && !found.includes(value.sender) ? [...found, value.sender] : found
  const trigger = (text: string) => (
    <>
      <span className="select-menu-value">{text}</span>
      <ChevronDownIcon width={15} height={15} className="select-menu-chevron" />
    </>
  )
  const people = [
    { value: '', label: t('shared.anyone') },
    ...senders.map((id) => ({ value: id, label: senderName(members, id, meId, t) })),
  ]
  const orders = (['newest', 'oldest'] as const).map((order) => ({ value: order, label: t(`shared.${order}`) }))
  return (
    <div className="shared-filters">
      {section === 'files' && <FileSearch value={value.q} onChange={(q) => onChange({ ...value, q })} />}
      <SelectMenu
        className="select-menu shared-filter"
        label={t('shared.sentBy')}
        value={value.sender}
        options={people}
        onChange={(sender) => onChange({ ...value, sender })}
        trigger={trigger(t('shared.sentByName', { name: people.find((p) => p.value === value.sender)?.label ?? '' }))}
      />
      <SelectMenu
        className="select-menu shared-filter"
        label={t('shared.order')}
        value={value.order}
        options={orders}
        onChange={(order) => onChange({ ...value, order })}
        trigger={trigger(t(`shared.${value.order}`))}
      />
    </div>
  )
}

/** 本机时区里是哪一天：2026-12-23，和服务器给的 days 对得上 */
function dayKey(iso: string) {
  const d = new Date(iso)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

/** 每组上面的日期：今天、昨天、12月23日，不是今年的带年份 */
function dayTitle(iso: string, lang: string, t: TFunction) {
  const now = new Date()
  const key = dayKey(iso)
  if (key === dayKey(now.toISOString())) return t('chat.today')
  if (key === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toISOString())) return t('chat.yesterday')
  const d = new Date(iso)
  return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', {
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    month: lang === 'en' ? 'short' : 'long',
    day: 'numeric',
  }).format(d)
}

/** 按天分组：上面日期和这天几个，下面 children 画这一天的。一天的可能只拉到一半，数量用服务器数好的 */
function DayGroups<T extends { createdAt: string }>({ list, days, children }: {
  list: T[]
  days: { date: string; count: number }[] | null | undefined
  children: (group: T[]) => ReactNode
}) {
  const { t, i18n } = useTranslation()
  const groups = new Map<string, T[]>()
  for (const item of list) {
    const key = dayKey(item.createdAt)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  const counts = new Map(days?.map((d) => [d.date, d.count]))
  return [...groups].map(([day, group]) => (
    <section key={day} className="shared-day" aria-labelledby={`shared-day-${day}`}>
      <h3 id={`shared-day-${day}`} className="shared-day-title">
        {dayTitle(group[0].createdAt, i18n.language, t)}{' '}
        <span className="shared-day-count">{t('shared.dayCount', { count: counts.get(day) ?? group.length })}</span>
      </h3>
      {children(group)}
    </section>
  ))
}

/**
 * 「删除」：点了记下是哪条消息，弹窗问过再删（自己刚发的能为所有人撤回，别的只从自己这里删）。
 * 返回 开始删、弹窗（放到页面里）
 */
function useDeleteShared(c: Conversation, link = false) {
  const meId = useMe().data?.id
  const [source, setSource] = useState<MediaSource | null>(null)
  const start = (item: Pick<SharedFile, 'messageId' | 'seq' | 'senderId' | 'createdAt'>) =>
    setSource({ conversationId: c.id, messageId: item.messageId, seq: item.seq, senderId: item.senderId, createdAt: item.createdAt })
  const dialog = source && meId && (
    <DeleteSharedDialog key={source.messageId} source={source} link={link} meId={meId} onClose={() => setSource(null)} />
  )
  return { start, dialog }
}

function DeleteButton({ name, className = '', onClick }: { name: string; className?: string; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <button type="button" className={`files-act ${className}`.trim()} aria-label={t('shared.deleteName', { name })} title={t('chat.delete')} onClick={onClick}>
      <TrashIcon />
    </button>
  )
}

function MediaGrid({ conversation: c, members, filter }: ListProps) {
  const { t, i18n } = useTranslation()
  const meId = useMe().data?.id
  const files = useSharedFiles(c.id, true, 'media', filter)
  const oldestFirst = filter.order === 'oldest'
  const remove = useDeleteShared(c)
  const [viewing, setViewing] = useState<{ id: string; opened: string } | null>(null)
  const list = useMemo(() => files.data?.pages.flatMap((p) => p.files) ?? [], [files.data])
  // 看图时按聊天里的顺序翻（旧的在前，往左滑是更新的），和在聊天里点开一样
  const album = useMemo(() => {
    const all = list.map(asAttachment)
    return oldestFirst ? all : all.reverse()
  }, [list, oldestFirst])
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
      <DayGroups list={list} days={files.data?.pages[0]?.days}>
        {(group) => (
          <ul className="shared-grid">
            {group.map((f) => {
              const video = isVideoAttachment(asAttachment(f))
              return (
                <li key={f.id} className="shared-tile-item">
                  <button
                    type="button"
                    className="shared-tile"
                    aria-label={t(video ? 'chat.openVideo' : 'chat.openImage', { name: f.fileName })}
                    onClick={() => setViewing({ id: f.id, opened: f.id })}
                  >
                    {video ? <VideoThumb file={f} /> : <MenuImage picture={filePicture(f.id)} src={f.thumbnail ? thumbnailUrl(f.id) : fileUrl(f.id)} loading="lazy" />}
                  </button>
                  {/* 只有鼠标停上去才出来；手机上点开大图，在那里删 */}
                  <DeleteButton name={f.fileName} className="shared-tile-delete" onClick={() => remove.start(f)} />
                  <p className="shared-caption">
                    <span className="shared-caption-name name-clip">{senderName(members, f.senderId, meId, t)}</span>
                    <time dateTime={f.createdAt}>{time(f.createdAt, i18n.language)}</time>
                  </p>
                </li>
              )
            })}
          </ul>
        )}
      </DayGroups>
      {files.hasNextPage && (
        <button type="button" className="btn btn-quiet convo-tab-more" disabled={files.isFetchingNextPage} onClick={() => void files.fetchNextPage()}>
          {t(oldestFirst ? 'shared.newerMedia' : 'shared.moreMedia')}
        </button>
      )}
      {/* 正看着的被撤回、在别的设备上删了：关掉，不跳到别的图 */}
      {viewing && album.some((a) => a.id === viewing.id) && (
        <ImageViewer
          images={album}
          currentId={viewing.id}
          openedId={viewing.opened}
          onShow={(id) => {
            setViewing({ ...viewing, id })
            // 翻到拉下来的头几个了（旧的在前时是最后几个）：接着拿下一页，能一直翻
            const at = album.findIndex((a) => a.id === id)
            if ((oldestFirst ? at >= album.length - 3 : at < 3) && files.hasNextPage && !files.isFetchingNextPage) void files.fetchNextPage()
          }}
          onClose={() => setViewing(null)}
          sourceOf={sourceOf}
        />
      )}
      {remove.dialog}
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

/** 文件名太长时中间省略，结尾（带扩展名）一直看得到：Screenshot_2026…_app.jpg */
function FileName({ name }: { name: string }) {
  const chars = Array.from(name)
  if (chars.length <= 20) return <span className="name-clip shared-file-name" title={name}>{name}</span>
  return (
    <span className="shared-file-name" title={name}>
      <span className="name-clip">{chars.slice(0, -10).join('')}</span>
      <span className="shared-file-tail">{chars.slice(-10).join('')}</span>
    </span>
  )
}

/** 能在页面里看的 PDF。太大的不行：要整个读进内存，手机会卡死，直接下载 */
const MAX_PDF = 50 * 1024 * 1024
const opensHere = (f: SharedFile) => f.mimeType === 'application/pdf' && f.size <= MAX_PDF

/** 「文件」里的一个音频：点一行就放、再点暂停，放的时候下面多一条能拖的进度。播放和消息里的音频卡片是同一套 */
function AudioRow({ file: f, sender, lang }: { file: SharedFile; sender: string; lang: string }) {
  const { state, toggle, meta, label, glyph, bar } = useAudioFile(f, lang)
  return (
    <span className={`shared-audio is-${state}`}>
      <button type="button" className="shared-file-open" aria-label={label} aria-busy={state === 'loading' || undefined} onClick={toggle}>
        <span className="attachment-audio-play shared-audio-glyph">{glyph}</span>
        <span className="shared-file-text">
          <FileName name={f.fileName} />
          <span className="shared-file-meta name-clip">{sender} · {meta}</span>
        </span>
        <time className="shared-file-time" dateTime={f.createdAt}>{time(f.createdAt, lang)}</time>
      </button>
      {bar}
    </span>
  )
}

/** 文件：一行一个。点一行打开（音频直接放，PDF 在页面里看，别的下载），右边是下载、存到我的文件、跳到那条消息、删除 */
function FileRows({ conversation: c, members, filter }: ListProps) {
  const { t, i18n } = useTranslation()
  const meId = useMe().data?.id
  const files = useSharedFiles(c.id, true, 'files', filter)
  const jump = useJump(c)
  const opener = useContext(FileOpener)
  const remove = useDeleteShared(c)
  const [viewing, setViewing] = useState<SharedFile | null>(null)
  const list = files.data?.pages.flatMap((p) => p.files) ?? []
  if (files.isPending) return null
  if (list.length === 0) {
    return <ListEmpty icon={filter.q ? <SearchIcon /> : <FileIcon />}>{t(filter.q ? 'files.noMatch' : 'details.noFiles')}</ListEmpty>
  }
  // 会话页里和气泡里的文件一样，在旁边打开；手机上的资料页没有，只有 PDF 能看
  const openHere = (f: SharedFile) =>
    opener ? opener.open(asAttachment(f), { messageId: f.messageId, seq: f.seq, senderId: f.senderId, sentAt: f.createdAt }) : setViewing(f)
  const row = (f: SharedFile) => (
    <>
      <FileBadgeIcon file={f} />
      <span className="shared-file-text">
        <FileName name={f.fileName} />
        <span className="shared-file-meta name-clip">
          {senderName(members, f.senderId, meId, t)} · {formatSize(f.size, i18n.language)}
        </span>
      </span>
      <time className="shared-file-time" dateTime={f.createdAt}>{time(f.createdAt, i18n.language)}</time>
    </>
  )
  return (
    <>
      <DayGroups list={list} days={files.data?.pages[0]?.days}>
        {(group) => (
          <ul className="shared-files">
            {group.map((f) => (
              <li key={f.id} className="shared-file">
                {isAudioFile(asAttachment(f)) ? (
                  <AudioRow file={f} sender={senderName(members, f.senderId, meId, t)} lang={i18n.language} />
                ) : (opener ? openedAs(asAttachment(f)) !== null : opensHere(f)) ? (
                  <button type="button" className="shared-file-open" aria-label={t('files.open', { name: f.fileName })} onClick={() => openHere(f)}>
                    {row(f)}
                  </button>
                ) : (
                  <a className="shared-file-open" href={attachmentUrl(f)} download={f.fileName} aria-label={t('shared.downloadName', { name: f.fileName })}>
                    {row(f)}
                  </a>
                )}
                <span className="shared-file-actions">
                  {/* 手机上点一行就是下载的，不用再放下载键；音频点了是播放，要留着 */}
                  <a className={`files-act${isAudioFile(asAttachment(f)) ? '' : ' shared-file-extra'}`} href={attachmentUrl(f)} download={f.fileName} aria-label={t('files.download')} title={t('files.download')}>
                    <DownloadIcon />
                  </a>
                  <span className="shared-file-extra">
                    <SaveToDrive attachmentId={f.id} name={f.fileName} />
                  </span>
                  <button type="button" className="files-act" aria-label={t('files.jump')} title={t('files.jump')} onClick={() => jump(f.messageId, f.seq)}>
                    <ChatIcon />
                  </button>
                  <DeleteButton name={f.fileName} onClick={() => remove.start(f)} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </DayGroups>
      {files.hasNextPage && (
        <button type="button" className="btn btn-quiet convo-tab-more" disabled={files.isFetchingNextPage} onClick={() => void files.fetchNextPage()}>
          {t(filter.order === 'oldest' ? 'shared.newerFiles' : 'details.moreFiles')}
        </button>
      )}
      {viewing && <PdfViewer file={viewing} sender={senderName(members, viewing.senderId, meId, t)} onClose={() => setViewing(null)} />}
      {remove.dialog}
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

function LinkCards({ conversation: c, members, filter }: ListProps) {
  const { t, i18n } = useTranslation()
  const meId = useMe().data?.id
  const links = useSharedLinks(c.id, true, filter)
  const jump = useJump(c)
  const remove = useDeleteShared(c, true)
  const list = links.data?.pages.flatMap((p) => p.links) ?? []
  if (links.isPending) return null
  if (list.length === 0) return <p className="convo-tab-empty">{t('shared.noLinks')}</p>
  return (
    <>
      <DayGroups list={list} days={links.data?.pages[0]?.days}>
        {(group) => (
          <ul className="shared-cards">
            {group.map((l) => {
              const { host, rest } = shortUrl(l.url)
              // Google 文件写名字和种类，不写一长串网址
              const google = googleKind(l.url)
              const kindName = google && t(`chat.google.${google}`)
              return (
                // 一条消息里重复的网址服务器只留一个
                <li key={`${l.messageId}:${l.url}`} className="shared-link">
                  {google ? <GoogleBadge kind={google} /> : (
                    <span className="convo-tab-icon">
                      <LinkIcon />
                    </span>
                  )}
                  <span className="convo-tab-text">
                    <a className="shared-link-url name-clip" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
                      <strong>{kindName ? (l.title ?? kindName) : host}</strong>
                      {!kindName && rest}
                    </a>
                    <button type="button" className="shared-link-jump" onClick={() => jump(l.messageId, l.seq)}
                      aria-label={t('shared.jumpTo', { name: displayName(members, l.senderId, t) })}>
                      <span className="shared-card-meta">
                        <span className="name-clip">{kindName && l.title ? `${kindName} · ` : ''}{senderName(members, l.senderId, meId, t)}</span>
                        <time dateTime={l.createdAt}>{time(l.createdAt, i18n.language)}</time>
                      </span>
                      {l.excerpt && l.excerpt !== l.url && (
                        <span className="convo-tab-excerpt">
                          <EmojiText text={l.excerpt} />
                        </span>
                      )}
                    </button>
                  </span>
                  <DeleteButton name={l.url} onClick={() => remove.start(l)} />
                </li>
              )
            })}
          </ul>
        )}
      </DayGroups>
      {links.hasNextPage && (
        <button type="button" className="btn btn-quiet convo-tab-more" disabled={links.isFetchingNextPage} onClick={() => void links.fetchNextPage()}>
          {t(filter.order === 'oldest' ? 'shared.newerLinks' : 'shared.moreLinks')}
        </button>
      )}
      {remove.dialog}
    </>
  )
}
