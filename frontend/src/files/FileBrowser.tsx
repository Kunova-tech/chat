import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FILE_TYPES, useFileCenter, useStarFile, type CenterFile, type FileFilter, type FileType } from '../api/fileCenter'
import { fileUrl, formatSize, thumbnailUrl } from '../api/files'
import { MOBILE, useMediaQuery } from '../chat/useMediaQuery'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ChatIcon, DownloadIcon, FileIcon, FilterIcon, SearchIcon, StarIcon } from '../ui/icons'
import { fileTime } from './fileKind'
import { useFileOpener, useJumpToMessage } from './opening'
import { SaveToDrive } from './drive/SaveToDrive'
import { FileArt, WhereLabel } from './parts'
import { useWhere } from './useWhere'
import { ListEmpty } from '../ui/ListEmpty'

/**
 * 一张文件表（「文件」页的「全部文件」、收到的、我发的、收藏、某个人的、某个聊天的）：
 * 上面是类型按钮和「按名称或人筛选」，下面电脑上是四列的表（名称、发在、发送人、时间），
 * 鼠标移到一行上时间那里换成「到聊天里看 / 下载 / 收藏」；手机上一行一个文件。
 * 点文件名：图片和视频整屏看，别的下载。
 * 「图片」「视频」两页是一格一格的相册，不是表
 */
export function FileBrowser({
  title,
  filter: base,
  fixedType,
  heading = 'h2',
  section = false,
}: {
  title: string
  filter: Omit<FileFilter, 'type' | 'q'>
  /** 「图片」「视频」页：类型固定，不显示类型按钮，排成相册 */
  fixedType?: FileType
  /** 这张表是页面的主标题（h1）还是首页里的一段（h2） */
  heading?: 'h1' | 'h2'
  /** 标题和手机顶上一排分区里的某一个一样（全部、收到的……）：手机上只留给读屏，分区已经标着在哪 */
  section?: boolean
}) {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const [type, setType] = useState<FileType | null>(fixedType ?? null)
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  // 打字停一下再查，不是每个字都发请求
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 250)
    return () => clearTimeout(timer)
  }, [typed])
  const list = useFileCenter({ ...base, type, q })
  const files = list.data?.pages.flatMap((p) => p.files) ?? []
  const where = useWhere()
  const jump = useJumpToMessage()
  const star = useStarFile()
  const { opener, viewer } = useFileOpener(files)
  const Heading = heading
  const album = fixedType === 'images' || fixedType === 'videos'
  const art = (f: CenterFile, cover = false) => (
    <FileArt file={f} content={fileUrl(f.id)} download={fileUrl(f.id, true)} thumb={thumbnailUrl(f.id)} cover={cover} />
  )

  const toggleStar = (f: CenterFile) => star.mutate({ id: f.id, starred: !f.starred })
  const empty = q || type ? t('files.noMatch') : t(`files.empty.${base.scope}`)

  const actions = (f: CenterFile) => (
    <span className="files-actions">
      <button type="button" className="files-act" aria-label={t('files.jump')} title={t('files.jump')} onClick={() => jump(f)}>
        <ChatIcon />
      </button>
      <a className="files-act" href={fileUrl(f.id, true)} download={f.fileName} aria-label={t('files.download')} title={t('files.download')}>
        <DownloadIcon />
      </a>
      <SaveToDrive attachmentId={f.id} name={f.fileName} />
      <button
        type="button"
        className={`files-act${f.starred ? ' is-starred' : ''}`}
        aria-pressed={f.starred}
        aria-label={t(f.starred ? 'files.unstar' : 'files.star')}
        title={t(f.starred ? 'files.unstar' : 'files.star')}
        onClick={() => toggleStar(f)}
      >
        <StarIcon fill={f.starred ? 'currentColor' : 'none'} />
      </button>
    </span>
  )

  const name = (f: CenterFile) => (
    <span className="files-name">
      {art(f)}
      <span className="files-name-text">
        <span className="files-name-line">
          <span className="name-clip" title={f.fileName}>{f.fileName}</span>
          {f.starred && <StarIcon className="files-star-mark" fill="currentColor" aria-label={t('files.starred')} aria-hidden={false} role="img" />}
        </span>
        <span className="files-meta">
          {narrow
            ? `${f.senderName ?? t('chat.formerMember')} · ${where(f.conversationId)?.label ?? t('files.someChat')} · ${fileTime(f.createdAt, i18n.language, t)}`
            : formatSize(f.size, i18n.language)}
        </span>
      </span>
    </span>
  )

  return (
    <section className="files-browser" aria-label={title}>
      <div className="files-toolbar">
        <Heading className={`files-heading${section ? ' is-section' : ''}`}>{title}</Heading>
        {!fixedType && (
          <div className="files-chips" role="group" aria-label={t('files.types.label')}>
            <button type="button" className="files-chip" aria-pressed={type === null} onClick={() => setType(null)}>
              {t('files.types.all')}
            </button>
            {FILE_TYPES.map((key) => (
              <button key={key} type="button" className="files-chip" aria-pressed={type === key} onClick={() => setType(key)}>
                {t(`files.types.${key}`)}
              </button>
            ))}
          </div>
        )}
        <label className="files-filter">
          <FilterIcon />
          <input
            type="search"
            value={typed}
            placeholder={t('files.filter')}
            aria-label={t('files.filter')}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
      </div>

      {list.isError ? (
        <div className="files-status">
          <ErrorNotice error={list.error} />
          <Button variant="quiet" onClick={() => void list.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : list.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : files.length === 0 ? (
        <ListEmpty icon={q || type ? <SearchIcon /> : <FileIcon />}>{empty}</ListEmpty>
      ) : album ? (
        <ul className="files-album">
          {files.map((f) => (
            <li key={f.id} className="files-album-item">
              {opener(f, 'files-album-open', t('files.open', { name: f.fileName }), art(f, true))}
              <span className="files-album-text">
                <span className="name-clip" title={f.fileName}>{f.fileName}</span>
                <span className="files-meta name-clip">
                  {`${f.senderName ?? t('chat.formerMember')} · ${fileTime(f.createdAt, i18n.language, t)}`}
                </span>
              </span>
              {actions(f)}
            </li>
          ))}
        </ul>
      ) : narrow ? (
        <ul className="files-rows">
          {files.map((f) => (
            <li key={f.id} className="files-row">
              {opener(f, 'files-row-open', t('files.open', { name: f.fileName }), name(f))}
              {actions(f)}
            </li>
          ))}
        </ul>
      ) : (
        <table className="files-table">
          <thead>
            <tr>
              <th scope="col" className="files-col-name">{t('files.columns.name')}</th>
              <th scope="col" className="files-col-where">{t('files.columns.where')}</th>
              <th scope="col" className="files-col-sender">{t('files.columns.sender')}</th>
              <th scope="col" className="files-col-time">{t('files.columns.time')}</th>
            </tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id} className="files-tr">
                <td>{opener(f, 'files-open', t('files.open', { name: f.fileName }), name(f))}</td>
                <td>
                  <button type="button" className="files-where-btn" onClick={() => jump(f)} aria-label={t('files.jumpTo', { name: f.fileName })}>
                    <WhereLabel where={where(f.conversationId)} />
                  </button>
                </td>
                <td>
                  <span className="name-clip">{f.senderName ?? t('chat.formerMember')}</span>
                </td>
                <td className="files-time-cell">
                  <span className="files-time">{fileTime(f.createdAt, i18n.language, t)}</span>
                  {actions(f)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.hasNextPage && (
        <Button variant="quiet" className="files-more" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t('files.more')}
        </Button>
      )}
      {viewer}
    </section>
  )
}
