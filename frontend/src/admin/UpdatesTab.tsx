import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { deleteRelease, releaseBoardKey, releasesKey, saveReleaseDraft, useReleaseBoard, type Release, type ReleaseBoard, type ReleaseContent } from '../api/releases'
import { errorMessage } from '../lib/errors'
import { ReleaseCard } from '../releases/ReleaseNotes'
import { plainText } from '../releases/richText'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PencilIcon, PlusIcon, SearchIcon, TrashIcon } from '../ui/icons'
import { ReleaseEditor } from './ReleaseEditor'

/** 搜索看的字：标题、小标题、正文、结束语，中文英文都算，再加版本号和谁发布的 */
const searchText = (content: ReleaseContent, ...more: (string | null)[]) =>
  [content.title, content.titleEn, content.section, content.sectionEn, content.closing, content.closingEn,
    plainText(content.body), plainText(content.bodyEn), ...more].join('\n').toLowerCase()

/**
 * 管理后台的「更新内容」分页（只有超级管理员，2026-12 按 count168 的公告页改）：一条一张卡片，新的在前，
 * 上面是「新增更新」和搜索。点铅笔、点新增打开弹窗写（ReleaseEditor），草稿只有一份，放在最前面
 */
export function UpdatesTab() {
  const { t } = useTranslation()
  const board = useReleaseBoard()
  if (!board.data) {
    return (
      <div className="updates-status">
        <ErrorNotice error={board.error} />
        {board.isPending && <p className="empty">{t('common.loading')}</p>}
      </div>
    )
  }
  return <UpdatesBoard board={board.data} />
}

function UpdatesBoard({ board }: { board: ReleaseBoard }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Release | 'draft' | null>(null)
  const [removing, setRemoving] = useState<Release | 'draft' | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null)

  const asked = search.trim().toLowerCase()
  const draft = board.draft && searchText(board.draft.content).includes(asked) ? board.draft : null
  const published = board.published.filter((r) => searchText(r.content, r.version, r.publisher).includes(asked))
  const total = board.published.length + (board.draft ? 1 : 0)
  const shown = published.length + (draft ? 1 : 0)

  const remove = async () => {
    if (!removing) return
    setBusy(true)
    try {
      if (removing === 'draft') {
        const none = { title: null, section: null, body: null, closing: null, titleEn: null, sectionEn: null, bodyEn: null, closingEn: null }
        client.setQueryData(releaseBoardKey, await saveReleaseDraft({ content: none, level: 'feature' }))
      } else {
        await deleteRelease(removing.id)
        client.setQueryData<ReleaseBoard>(releaseBoardKey, (old) => old && { ...old, published: old.published.filter((r) => r.id !== removing.id) })
        void client.invalidateQueries({ queryKey: releasesKey })
      }
      setNotice({ text: t('updates.deleted'), tone: 'ok' })
    } catch (err) {
      setNotice({ text: errorMessage(err, t), tone: 'error' })
      void client.invalidateQueries({ queryKey: releaseBoardKey })
    } finally {
      setBusy(false)
      setRemoving(null)
    }
  }

  const actions = (what: Release | 'draft') => (
    <>
      <button
        type="button"
        className="icon-button icon-button-small"
        aria-label={t('updates.edit')}
        title={t('updates.edit')}
        onClick={() => {
          setNotice(null)
          setEditing(what)
        }}
      >
        <PencilIcon />
      </button>
      <button
        type="button"
        className="icon-button icon-button-small release-delete"
        aria-label={t('updates.delete')}
        title={t('updates.delete')}
        onClick={() => setRemoving(what)}
      >
        <TrashIcon />
      </button>
    </>
  )

  const removed = removing === 'draft' ? board.draft?.content.title : removing?.content.title
  return (
    <div className="updates">
      <div className="updates-tools">
        <Button
          size="small"
          onClick={() => {
            setNotice(null)
            setEditing('draft')
          }}
        >
          <PlusIcon width={16} height={16} />
          {t(board.draft ? 'updates.resume' : 'updates.write')}
        </Button>
        <label className="updates-search">
          <SearchIcon width={16} height={16} />
          <input
            type="search"
            value={search}
            aria-label={t('updates.search')}
            placeholder={t('updates.search')}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      <div role="status">{notice && <div className={`notice notice-${notice.tone} updates-notice`}>{notice.text}</div>}</div>

      <div className="updates-list">
        {draft && (
          <ReleaseCard draft version="" date={draft.updatedAt} content={draft.content} actions={actions('draft')} />
        )}
        {published.map((r) => (
          <ReleaseCard
            key={r.id}
            version={r.version}
            date={r.publishedAt}
            content={r.content}
            publisher={r.publisher}
            latest={r.id === board.published[0].id}
            actions={actions(r)}
          />
        ))}
        {shown === 0 && <p className="updates-empty">{t(total === 0 ? 'releases.empty' : 'updates.noMatch')}</p>}
      </div>
      <p className="updates-count">{asked ? t('updates.countOf', { shown, total }) : t('updates.count', { count: total })}</p>

      {editing && (
        <ReleaseEditor
          key={editing === 'draft' ? 'draft' : editing.id}
          release={editing === 'draft' ? null : editing}
          draft={board.draft}
          latest={board.published[0]?.version}
          onDone={(text) => {
            setEditing(null)
            if (text) setNotice({ text, tone: 'ok' })
          }}
        />
      )}

      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t(removing === 'draft' ? 'updates.deleteDraftTitle' : 'updates.deleteTitle')}
        actions={
          <>
            <Button variant="quiet" onClick={() => setRemoving(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void remove()}>
              {t('updates.delete')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">
          {removing === 'draft'
            ? t('updates.deleteDraftText')
            : t('updates.deleteText', { title: `${removed ?? ''} · ${removing?.version ?? ''}` })}
        </p>
      </Dialog>
    </div>
  )
}
