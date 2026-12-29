import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  editRelease,
  publishRelease,
  releaseBoardKey,
  releasesKey,
  saveReleaseDraft,
  type Release,
  type ReleaseBoard,
  type ReleaseContent,
  type ReleaseLevel,
} from '../api/releases'
import { errorMessage } from '../lib/errors'
import { ReleaseBody } from '../releases/ReleaseNotes'
import { RichEditor } from '../releases/RichEditor'
import { plainText } from '../releases/richText'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { GiftIcon } from '../ui/icons'
import { nextVersion } from './releaseVersion'

type Name = keyof ReleaseContent
type Form = Record<Name, string>

const LEVELS: ReleaseLevel[] = ['feature', 'fix', 'big']
const NAMES: Name[] = ['title', 'section', 'body', 'closing', 'titleEn', 'sectionEn', 'bodyEn', 'closingEn']
/** 最多几个字，和后端 ReleaseDtos.Content 一样 */
const MAX = { title: 80, section: 80, closing: 200, titleEn: 120, sectionEn: 120, closingEn: 300 }

const fromContent = (content?: ReleaseContent): Form => Object.fromEntries(NAMES.map((n) => [n, content?.[n] ?? ''])) as Form
/** 没写的存成 null；正文只有空格、空行也算没写 */
const toContent = (form: Form): ReleaseContent =>
  Object.fromEntries(NAMES.map((n) => [n, (n === 'body' || n === 'bodyEn' ? plainText(form[n]) : form[n].trim()) ? form[n].trim() : null])) as unknown as ReleaseContent

/**
 * 写一篇更新、改发布过的：左边写，右边是同事点开铃铛看到的样子（窄屏上下排）。中文、英文各写一份，英文可以不写。
 * release 为空是新的一版（接着写 draft）。没存就关会先问；写到一半去了别的页，自动存成草稿。
 * onDone 的字是做成了什么，没有字是什么都没做
 */
export function ReleaseEditor({ release, draft, latest, onDone }: {
  release: Release | null
  draft: ReleaseBoard['draft']
  latest?: string
  onDone: (text?: string) => void
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [form, setForm] = useState(() => fromContent(release?.content ?? draft?.content))
  const [level, setLevel] = useState<ReleaseLevel>(draft?.level ?? 'feature')
  const [english, setEnglish] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null)
  const [asking, setAsking] = useState<'publish' | 'leave' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const content = toContent(form)
  const version = release?.version ?? nextVersion(latest, level)
  const hint = !content.title
    ? 'needTitle'
    : !content.body
      ? 'needBody'
      : !!content.titleEn !== !!content.bodyEn
        ? content.titleEn ? 'needBodyEn' : 'needTitleEn'
        : null

  // 写到一半去了别的页（浏览器后退、点通知）：没存的存成草稿，不让写的丢掉
  const left = useRef<{ content: ReleaseContent; level: ReleaseLevel } | null>(null)
  useEffect(() => {
    left.current = dirty && !release ? { content: toContent(form), level } : null
  }, [dirty, release, form, level])
  useEffect(
    () => () => {
      if (!left.current) return
      void saveReleaseDraft(left.current)
        .then((saved) => client.setQueryData(releaseBoardKey, saved))
        .catch(() => undefined)
    },
    [client],
  )

  const done = (text?: string) => {
    left.current = null
    onDone(text)
  }
  const close = () => {
    if (busy) return
    if (dirty) setAsking('leave')
    else done()
  }

  async function run(kind: 'save' | 'publish', work: () => Promise<string>) {
    setBusy(kind)
    setError(null)
    try {
      done(await work())
    } catch (err) {
      setError(errorMessage(err, t))
      setBusy(null)
      // 别人刚发过：号变了，重新拉一次再让他看
      if (kind === 'publish') void client.invalidateQueries({ queryKey: releaseBoardKey })
    }
  }

  const save = () =>
    run('save', async () => {
      if (!release) {
        client.setQueryData(releaseBoardKey, await saveReleaseDraft({ content, level }))
        return t('updates.saved')
      }
      const edited = await editRelease(release.id, { content, level })
      client.setQueryData<ReleaseBoard>(
        releaseBoardKey,
        (old) => old && { ...old, published: old.published.map((r) => (r.id === edited.id ? edited : r)) },
      )
      void client.invalidateQueries({ queryKey: releasesKey })
      return t('updates.edited')
    })

  const publish = () => {
    setAsking(null)
    void run('publish', async () => {
      const made = await publishRelease({ content, level, version })
      client.setQueryData<ReleaseBoard>(releaseBoardKey, (old) => old && { draft: null, published: [made, ...old.published] })
      void client.invalidateQueries({ queryKey: releasesKey })
      return t('updates.published', { version: made.version })
    })
  }

  const key = (name: 'title' | 'section' | 'body' | 'closing') => (english ? (`${name}En` as const) : name)
  const change = (name: Name, value: string) => {
    setError(null)
    setDirty(true)
    setForm((old) => ({ ...old, [name]: value }))
  }
  // 占位的默认句子跟着写的语言，不是界面语言
  const words = i18n.getFixedT(english ? 'en' : 'zh')
  const line = (name: 'title' | 'section' | 'closing', placeholder: string) => (
    <label className="release-field">
      <span>
        {t(`updates.${name}`)}
        {name === 'title' && !english && <em>{t('updates.required')}</em>}
      </span>
      <input
        className="input"
        value={form[key(name)]}
        maxLength={MAX[key(name) as keyof typeof MAX]}
        placeholder={placeholder}
        onChange={(e) => change(key(name), e.target.value)}
      />
    </label>
  )

  return (
    <>
      <Dialog
        open
        holdOpen
        keepOpen
        className="release-dialog"
        title={t(release ? 'updates.editTitle' : 'updates.write')}
        onClose={close}
        actions={
          <>
            <p className={`release-hint${error ? ' is-error' : ''}`} role="status">
              {error ?? (hint && t(`updates.${hint}`))}
            </p>
            <Button variant="quiet" disabled={busy !== null} onClick={close}>
              {t('common.cancel')}
            </Button>
            {release ? (
              <Button busy={busy === 'save'} disabled={!!hint || !dirty} onClick={() => void save()}>
                {t('updates.saveEdit')}
              </Button>
            ) : (
              <>
                <Button variant="quiet" busy={busy === 'save'} disabled={!dirty || busy !== null} onClick={() => void save()}>
                  {t('updates.saveDraft')}
                </Button>
                <Button busy={busy === 'publish'} disabled={!!hint || busy !== null} onClick={() => setAsking('publish')}>
                  {t('updates.publish')}
                </Button>
              </>
            )}
          </>
        }
      >
        <div className="release-bar">
          <span className="release-pill" data-testid="release-version">{version}</span>
          {release ? (
            <span className="release-note">{t('updates.sameVersion')}</span>
          ) : (
            latest && (
              <div className="updates-choices" role="group" aria-label={t('updates.level')}>
                {LEVELS.map((x) => (
                  <button
                    key={x}
                    type="button"
                    aria-pressed={level === x}
                    title={t(`updates.levelHint.${x}`)}
                    onClick={() => {
                      setLevel(x)
                      setDirty(true)
                    }}
                  >
                    {t(`updates.levels.${x}`)}
                  </button>
                ))}
              </div>
            )
          )}
          <div className="updates-choices release-language" role="group" aria-label={t('updates.language')}>
            <button type="button" aria-pressed={!english} onClick={() => setEnglish(false)}>
              中文
            </button>
            <button type="button" aria-pressed={english} onClick={() => setEnglish(true)}>
              English
            </button>
          </div>
        </div>
        <div className="release-columns">
          <section className="release-pane" aria-label={t('updates.content')}>
            <h3>{t('updates.content')}</h3>
            {english && <p className="release-note">{t('updates.englishHint')}</p>}
            {line('title', t('updates.titleHint'))}
            {line('section', t('updates.orDefault', { text: words('releases.section') }))}
            <div className="release-field release-field-body">
              <span>
                {t('updates.body')}
                {!english && <em>{t('updates.required')}</em>}
              </span>
              <RichEditor
                key={english ? 'en' : 'zh'}
                value={form[key('body')]}
                label={t('updates.body')}
                placeholder={t('updates.bodyHint')}
                onChange={(html) => change(key('body'), html)}
              />
            </div>
            {line('closing', t('updates.orDefault', { text: words('releases.closing') }))}
          </section>
          <section className="release-pane" aria-label={t('updates.preview')}>
            <h3>{t('updates.preview')}</h3>
            <div className="news release-preview">
              <div className="news-head">
                <span className="release-gift" aria-hidden="true">
                  <GiftIcon />
                </span>
                <span className="news-text">
                  <span className={`news-title${content[key('title')] ? '' : ' release-ghost'}`}>
                    {content[key('title')] ?? t('updates.title')}
                  </span>
                  <span className="news-when">
                    {version} · {t('updates.justNow')}
                  </span>
                </span>
              </div>
              <div className="news-body">
                <ReleaseBody
                  en={english}
                  section={content[key('section')]}
                  body={content[key('body')]}
                  closing={content[key('closing')]}
                  placeholder={t('updates.previewEmpty')}
                />
              </div>
            </div>
            <p className="release-note">{t('updates.previewHint')}</p>
          </section>
        </div>
      </Dialog>

      <Dialog
        open={asking === 'publish'}
        onClose={() => setAsking(null)}
        title={t('updates.confirmTitle', { version })}
        actions={
          <>
            <Button variant="quiet" onClick={() => setAsking(null)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={publish}>{t('updates.publish')}</Button>
          </>
        }
      >
        <p className="dialog-text">{t('updates.confirm')}</p>
      </Dialog>
      <Dialog
        open={asking === 'leave'}
        onClose={() => setAsking(null)}
        title={t('updates.leaveTitle')}
        actions={
          <>
            <Button variant="quiet" onClick={() => setAsking(null)}>
              {t('updates.keepWriting')}
            </Button>
            <Button variant="danger" onClick={() => done()}>
              {t('updates.discard')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('updates.leaveText')}</p>
      </Dialog>
    </>
  )
}
