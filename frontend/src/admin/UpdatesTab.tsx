import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RELEASE_TAGS,
  editRelease,
  publishRelease,
  releaseBoardKey,
  releasesKey,
  saveReleaseDraft,
  useReleaseBoard,
  type ReleaseBoard,
  type ReleaseItem,
  type ReleaseTag,
} from '../api/releases'
import { useNow } from '../calendar/useNow'
import { errorMessage } from '../lib/errors'
import { formatDate } from '../lib/format'
import { ReleaseNotes } from '../releases/ReleaseNotes'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CloseIcon, PlusIcon } from '../ui/icons'
import { nextVersion } from './releaseVersion'

/** 正在写的一条：输入框里都是字符串；key 只给 React 认行用 */
interface Row {
  key: number
  tag: ReleaseTag
  title: string
  detail: string
  titleEn: string
  detailEn: string
}

interface Form {
  rows: Row[]
  big: boolean
  /** 改过、还没存 */
  dirty: boolean
}

const DRAFT = 'draft'
const MAX_ROWS = 20

let lastKey = 0
const row = (tag: ReleaseTag, item?: ReleaseItem): Row => ({
  key: ++lastKey,
  tag: item?.tag ?? tag,
  title: item?.title ?? '',
  detail: item?.detail ?? '',
  titleEn: item?.titleEn ?? '',
  detailEn: item?.detailEn ?? '',
})
const formOf = (items: ReleaseItem[] | undefined, big = false): Form => ({
  rows: items?.length ? items.map((item) => row(item.tag, item)) : [row('new')],
  big,
  dirty: false,
})
const isBlank = (r: Row) => !(r.title + r.detail + r.titleEn + r.detailEn).trim()
/** 整条没写的不要 */
const written = (form: Form): ReleaseItem[] =>
  form.rows.filter((r) => !isBlank(r)).map(({ tag, title, detail, titleEn, detailEn }) => ({ tag, title, detail, titleEn, detailEn }))

/**
 * 管理后台的「更新内容」分页（只有超级管理员）：每一轮更新自己写一版，发布后所有公司的人「动态」里多一条。
 * 左边是草稿和发布过的，中间写，右边是同事会看到的样子（手机上从上往下排）。版本号自动加，发布后能改字、号不变。
 * 换着看别的版本时没存的字留着；离开这一页时，没存的草稿自动存一次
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
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const now = useNow(60_000)
  const [picked, setPicked] = useState(DRAFT)
  const [forms, setForms] = useState<Record<string, Form>>(() => ({ [DRAFT]: formOf(board.draft?.items, board.draft?.big) }))
  const [english, setEnglish] = useState(false)
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null)
  const [asking, setAsking] = useState(false)
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null)

  const release = board.published.find((r) => r.id === picked)
  const id = release ? release.id : DRAFT
  const form = forms[id] ?? formOf(release?.items)
  // 一个字还没写时，按选着的标签先算
  const blank = form.rows.every(isBlank)
  const next = nextVersion(board.published[0]?.version, (blank ? form.rows : written(form)).map((x) => x.tag), form.big)
  const version = release?.version ?? next.version
  const items = written(form)
  const ready = items.length > 0 && items.every((x) => x.title?.trim())

  // 离开这一页：没存的草稿存一次，不让写了一半的丢掉
  const draft = useRef(forms[DRAFT])
  useEffect(() => {
    draft.current = forms[DRAFT]
  }, [forms])
  useEffect(
    () => () => {
      const left = draft.current
      if (!left.dirty) return
      void saveReleaseDraft({ items: written(left), big: left.big })
        .then((saved) => client.setQueryData(releaseBoardKey, saved))
        .catch(() => undefined)
    },
    [client],
  )

  const change = (patch: Partial<Form>) => {
    setNotice(null)
    setForms((all) => ({ ...all, [id]: { ...form, ...patch, dirty: true } }))
  }
  const changeRow = (key: number, patch: Partial<Row>) =>
    change({ rows: form.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) })
  const removeRow = (key: number) => {
    const rows = form.rows.filter((r) => r.key !== key)
    change({ rows: rows.length ? rows : [row('new')] })
  }
  const pick = (key: string) => {
    setPicked(key)
    setNotice(null)
  }

  async function run(kind: 'save' | 'publish', work: () => Promise<string>) {
    setBusy(kind)
    setNotice(null)
    try {
      setNotice({ text: await work(), tone: 'ok' })
    } catch (err) {
      setNotice({ text: errorMessage(err, t), tone: 'error' })
      // 别人刚发过：号变了，重新拉一次再让他看
      if (kind === 'publish') void client.invalidateQueries({ queryKey: releaseBoardKey })
    } finally {
      setBusy(null)
    }
  }

  const save = () =>
    run('save', async () => {
      if (release) {
        await editRelease(release.id, { items, big: false })
        await Promise.all([
          client.invalidateQueries({ queryKey: releaseBoardKey }),
          client.invalidateQueries({ queryKey: releasesKey }),
          client.invalidateQueries({ queryKey: ['activity', 'list'] }),
        ])
        setForms((all) => ({ ...all, [id]: { ...form, dirty: false } }))
        return t('updates.edited')
      }
      client.setQueryData(releaseBoardKey, await saveReleaseDraft({ items, big: form.big }))
      setForms((all) => ({ ...all, [DRAFT]: { ...form, dirty: false } }))
      return t('updates.saved')
    })

  const publish = () => {
    setAsking(false)
    void run('publish', async () => {
      const done = await publishRelease({ items, big: form.big, version })
      client.setQueryData<ReleaseBoard>(releaseBoardKey, (old) => old && { draft: null, published: [done, ...old.published] })
      void client.invalidateQueries({ queryKey: releasesKey })
      setForms((all) => ({ ...all, [DRAFT]: formOf(undefined) }))
      setPicked(done.id)
      return t('updates.published', { version: done.version })
    })
  }

  const field = (r: Row, name: 'title' | 'detail') => {
    const key = english ? (`${name}En` as const) : name
    return (
      <input
        className="input"
        value={r[key]}
        maxLength={name === 'title' ? (english ? 120 : 80) : english ? 300 : 200}
        aria-label={t(`updates.${name}`)}
        placeholder={(english && r[name]) || t(`updates.${name}Hint`)}
        onChange={(e) => changeRow(r.key, { [key]: e.target.value })}
      />
    )
  }

  return (
    <div className="updates">
      <section className="updates-list" aria-label={t('updates.list')}>
        <button type="button" className="platform-item" aria-current={!release ? 'page' : undefined} onClick={() => pick(DRAFT)}>
          <PlusIcon width={16} height={16} />
          <span className="updates-list-version">{t('updates.write')}</span>
          {(board.draft || forms[DRAFT].dirty) && <span className="platform-item-count">{t('updates.draft')}</span>}
        </button>
        {board.published.map((r) => (
          <button
            key={r.id}
            type="button"
            className="platform-item"
            aria-current={r.id === release?.id ? 'page' : undefined}
            onClick={() => pick(r.id)}
          >
            <span className="updates-list-version">{r.version}</span>
            <span className="platform-item-count">{formatDate(r.publishedAt, i18n.language)}</span>
          </button>
        ))}
      </section>

      <section className="updates-edit" aria-label={t('updates.edit')}>
        <header className="updates-head">
          <div>
            <h2 className="updates-version">{version}</h2>
            <p className="updates-why">{t(release ? 'updates.why.done' : `updates.why.${next.why}`)}</p>
          </div>
          <div className="updates-choices" role="group" aria-label={t('updates.language')}>
            <button type="button" aria-pressed={!english} onClick={() => setEnglish(false)}>
              中文
            </button>
            <button type="button" aria-pressed={english} onClick={() => setEnglish(true)}>
              English
            </button>
          </div>
        </header>
        {english && <p className="updates-why">{t('updates.englishHint')}</p>}

        {form.rows.map((r) => (
          <div key={r.key} className="updates-row" role="group" aria-label={r.title || t('updates.item')}>
            <div className="updates-row-head">
              <div className="updates-choices" role="group" aria-label={t('updates.tag')}>
                {RELEASE_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`release-tag is-${tag}`}
                    aria-pressed={r.tag === tag}
                    onClick={() => changeRow(r.key, { tag })}
                  >
                    {t(`releases.tag.${tag}`)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="icon-button icon-button-small"
                aria-label={t('updates.remove')}
                title={t('updates.remove')}
                onClick={() => removeRow(r.key)}
              >
                <CloseIcon />
              </button>
            </div>
            {field(r, 'title')}
            {field(r, 'detail')}
          </div>
        ))}

        <Button
          size="small"
          variant="quiet"
          disabled={form.rows.length >= MAX_ROWS}
          onClick={() => change({ rows: [...form.rows, row('better')] })}
        >
          {t('updates.add')}
        </Button>
        {!release && board.published.length > 0 && (
          <label className="updates-big">
            <input type="checkbox" checked={form.big} onChange={(e) => change({ big: e.target.checked })} />
            {t('updates.big')}
          </label>
        )}

        <div className="updates-actions">
          {release ? (
            <Button busy={busy === 'save'} disabled={!ready || !form.dirty} onClick={() => void save()}>
              {t('updates.saveEdit')}
            </Button>
          ) : (
            <>
              <Button busy={busy === 'publish'} disabled={!ready || busy !== null} onClick={() => setAsking(true)}>
                {t('updates.publish')}
              </Button>
              <Button variant="quiet" busy={busy === 'save'} disabled={!form.dirty || busy !== null} onClick={() => void save()}>
                {t('updates.saveDraft')}
              </Button>
            </>
          )}
        </div>
        <div role="status">{notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}</div>
      </section>

      <section className="updates-preview" aria-label={t('updates.preview')}>
        <p className="updates-preview-title">{t('updates.preview')}</p>
        <div className="updates-preview-card">
          {items.some((x) => x.title?.trim()) ? (
            <ReleaseNotes
              version={version}
              date={formatDate(release?.publishedAt ?? new Date(now).toISOString(), english ? 'en' : 'zh')}
              items={items.filter((x) => x.title?.trim())}
              english={english}
            />
          ) : (
            <p className="updates-why">{t('updates.previewEmpty')}</p>
          )}
        </div>
      </section>

      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={t('updates.confirmTitle', { version })}
        actions={
          <>
            <Button variant="quiet" onClick={() => setAsking(false)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={publish}>{t('updates.publish')}</Button>
          </>
        }
      >
        <p>{t('updates.confirm')}</p>
      </Dialog>
    </div>
  )
}
