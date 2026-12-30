import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useComments, useDriveExtras, useShareTargets, type CommentPerson, type DriveComment, type DriveItem } from '../../api/drive'
import { PersonAvatar } from '../../chat/PersonAvatar'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { AtIcon, CloseIcon, ArrowUpIcon } from '../../ui/icons'
import { fileTime } from '../fileKind'

/** 正文里的「@名字」标出来（只标真的 @ 了的人） */
function Body({ text, mentions }: { text: string; mentions: CommentPerson[] }) {
  const names = mentions.map((m) => m.name).filter((n): n is string => !!n)
  if (names.length === 0) return <>{text}</>
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const parts = text.split(new RegExp(`(@(?:${escaped.join('|')}))`, 'g'))
  return (
    <>
      {parts.map((p, i) => (p.startsWith('@') && names.includes(p.slice(1)) ? <span key={i} className="mention">{p}</span> : p))}
    </>
  )
}

/** 输入框最后一个「@」后面正在打的字（没有在 @ 人时是 null） */
const typingMention = (text: string) => {
  const m = /(?:^|\s)@([^\s@]{0,20})$/.exec(text)
  return m ? m[1] : null
}

/**
 * 文件评论（ADR-0029）：预览右边一栏（手机上从底下拉出来）。可以对着正在看的那一页；@ 的同事在「动态」里收到，
 * 能看到这个文件的人才收得到、看得到。已解决的默认收起来
 */
export function CommentsPanel({
  item,
  page,
  onJump,
  onClose,
}: {
  item: DriveItem
  /** 正在看第几页（PDF、Office 预览才有） */
  page: number | null
  /** 翻到那一页；没有页可翻时（编辑器里）不给 */
  onJump?: (page: number) => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const comments = useComments(item.id)
  const { comment, resolve, removeComment } = useDriveExtras()
  const [text, setText] = useState('')
  const [mentions, setMentions] = useState<CommentPerson[]>([])
  const [replyTo, setReplyTo] = useState<DriveComment | null>(null)
  const [onPage, setOnPage] = useState(true)
  const [showResolved, setShowResolved] = useState(false)
  const typing = typingMention(text)
  const people = useShareTargets(typing ?? '')
  const all = comments.data?.comments ?? []
  const open = all.filter((c) => !c.resolved)
  const resolved = all.filter((c) => c.resolved)
  const shown = showResolved ? all : open

  const pick = (p: CommentPerson) => {
    setText(text.replace(/@([^\s@]{0,20})$/, `@${p.name} `))
    if (!mentions.some((m) => m.id === p.id)) setMentions([...mentions, p])
  }

  const submit = () => {
    const body = text.trim()
    if (!body || comment.isPending) return
    const ids = mentions.filter((m) => body.includes(`@${m.name}`)).map((m) => m.id)
    comment.mutate(
      { id: item.id, body, parentId: replyTo?.id ?? null, page: !replyTo && onPage ? page : null, mentionIds: ids },
      {
        onSuccess: () => {
          setText('')
          setMentions([])
          setReplyTo(null)
          setOnPage(true)
          void comments.refetch()
        },
      },
    )
  }

  const when = (iso: string) => fileTime(iso, i18n.language, t)
  const name = (p?: CommentPerson | null) => p?.name ?? t('chat.formerMember')
  const entry = (c: DriveComment, reply = false): ReactNode => (
    <div className={reply ? 'drive-reply' : 'drive-comment-main'}>
      <p className="drive-comment-head">
        <strong>{name(c.author)}</strong>
        <span className="files-meta">{when(c.createdAt)}</span>
        {!reply && c.page && (onJump ? (
          <button type="button" className="drive-page-tag" onClick={() => onJump(c.page!)}>
            {t('drive.comments.page', { n: c.page })}
          </button>
        ) : <span className="files-meta">{t('drive.comments.page', { n: c.page })}</span>)}
      </p>
      <p className="drive-comment-body">
        <Body text={c.body} mentions={c.mentions} />
      </p>
    </div>
  )

  return (
    <aside className="drive-side drive-comments" aria-label={t('drive.comments.title')}>
      <header className="drive-side-head">
        <h2>{t('drive.comments.count', { count: open.length })}</h2>
        {resolved.length > 0 && (
          <button type="button" className="drive-side-link" aria-pressed={showResolved} onClick={() => setShowResolved(!showResolved)}>
            {t(showResolved ? 'drive.comments.hideResolved' : 'drive.comments.showResolved', { count: resolved.length })}
          </button>
        )}
        <button type="button" className="files-act" aria-label={t('common.close')} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      {comments.isError && <ErrorNotice error={comments.error} />}
      <ol className="drive-comment-list">
        {shown.length === 0 && comments.isSuccess && <li className="files-meta drive-comment-empty">{t('drive.comments.empty')}</li>}
        {shown.map((c) => (
          <li key={c.id} className={`drive-comment${c.resolved ? ' is-resolved' : ''}`}>
            <PersonAvatar name={name(c.author)} userId={c.author?.id} src={c.author?.avatarUrl} size={28} />
            <div>
              {entry(c)}
              {c.replies.map((r) => (
                <div key={r.id} className="drive-reply-row">
                  <PersonAvatar name={name(r.author)} userId={r.author?.id} src={r.author?.avatarUrl} size={20} />
                  {entry(r, true)}
                  {r.canDelete && (
                    <button type="button" className="drive-comment-link" onClick={() => removeComment.mutate({ id: item.id, commentId: r.id })}>
                      {t('drive.comments.delete')}
                    </button>
                  )}
                </div>
              ))}
              <p className="drive-comment-actions">
                {c.resolved ? (
                  <>
                    <span className="files-meta">{t('drive.comments.resolvedBy', { name: name(c.resolvedBy) })}</span>
                    {c.canResolve && (
                      <button type="button" className="drive-comment-link" onClick={() => resolve.mutate({ id: item.id, commentId: c.id, resolved: false })}>
                        {t('drive.comments.reopen')}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button type="button" className="drive-comment-link" onClick={() => setReplyTo(c)}>
                      {t('drive.comments.reply')}
                    </button>
                    {c.canResolve && (
                      <button type="button" className="drive-comment-link" onClick={() => resolve.mutate({ id: item.id, commentId: c.id, resolved: true })}>
                        {t('drive.comments.resolve')}
                      </button>
                    )}
                  </>
                )}
                {c.canDelete && (
                  <button type="button" className="drive-comment-link" onClick={() => removeComment.mutate({ id: item.id, commentId: c.id })}>
                    {t('drive.comments.delete')}
                  </button>
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>

      <form
        className="drive-composer"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {typing !== null && (people.data?.people.length ?? 0) > 0 && (
          <ul className="drive-mention-menu" role="listbox" aria-label={t('drive.comments.mention')}>
            {people.data!.people.slice(0, 6).map((p) => (
              <li key={p.id} role="option" aria-selected={false}>
                <button type="button" onClick={() => pick({ id: p.id, name: p.name, avatarUrl: p.avatarUrl })}>
                  <PersonAvatar name={p.name} userId={p.id} src={p.avatarUrl} size={22} />
                  {p.name}
                </button>
              </li>
            ))}
          </ul>
        )}
        {replyTo && (
          <p className="drive-composer-reply">
            {t('drive.comments.replyingTo', { name: name(replyTo.author) })}
            <button type="button" className="files-act" aria-label={t('common.cancel')} onClick={() => setReplyTo(null)}>
              <CloseIcon />
            </button>
          </p>
        )}
        <textarea
          className="drive-composer-input"
          rows={2}
          maxLength={2000}
          aria-label={t('drive.comments.write')}
          placeholder={t('drive.comments.placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="drive-composer-bar">
          {!replyTo && page !== null && onPage && (
            <span className="drive-page-chip">
              {t('drive.comments.onPage', { n: page })}
              <button type="button" aria-label={t('drive.comments.notOnPage')} onClick={() => setOnPage(false)}>
                <CloseIcon />
              </button>
            </span>
          )}
          <span className="drive-composer-gap" />
          <button type="button" className="files-act" aria-label={t('drive.comments.mention')} onClick={() => setText(`${text}${text && !text.endsWith(' ') ? ' ' : ''}@`)}>
            <AtIcon />
          </button>
          <button type="submit" className="drive-send" aria-label={t('drive.comments.send')} disabled={!text.trim() || comment.isPending}>
            <ArrowUpIcon />
          </button>
        </div>
        {comment.isError && <ErrorNotice error={comment.error} />}
        <p className="files-meta drive-composer-hint">{t('drive.comments.hint')}</p>
      </form>
    </aside>
  )
}
