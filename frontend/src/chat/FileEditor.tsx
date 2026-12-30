import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { openFileEditor, type FileEditorSetup } from '../api/fileVersions'
import { askOffline, BUSY_MS, holdOffline, noteOffline, sendOffline, tryLater, type HeldOffline } from './offlineEdits'
import { printMode, printPdf } from './printPdf'
import { EditorTimeout, type OfflineState } from './useFileEditing'

/** 编辑器外框 deploy/office/editor.html、phone.js 改了就加一：浏览器会一直缓存它 */
const FRAME = '/web-apps/apps/api/documents/chat/editor.html?v=6'
/** 这么久编辑器的界面还没出来就说打不开（网慢时第一次要下载十几 MB） */
const PATIENCE = 90_000

export interface FileEditorHandle {
  /** 要关了：正在打的那一格先算打完。编辑器收到了（或者等不到）就好。返回 true 是断网了，改动存在这台设备上 */
  finish: () => Promise<boolean>
  /** 手机上：标题那一条、⋯ 里的撤销、查找、打印，交给编辑器做 */
  run: (command: EditorCommand) => void
}

export type EditorCommand = 'undo' | 'find' | 'print'

/** 手机上编辑器现在怎么样：能不能撤销，是不是正在改（Word 先是看，点了「编辑」才改） */
export interface PhoneState {
  undo: boolean
  editing: boolean
}

interface Props {
  ref?: Ref<FileEditorHandle>
  /** 打开编辑器的接口：/api/files/<id>/editor 或 /api/drive/items/<id>/editor */
  url: string
  /** 文件名：断网时改的要另存时用 */
  name: string
  phone: boolean
  /** 手机上底部那一排（画在外框里，deploy/office/phone.js）：asks 是要交回来做的，start 是 Word 一打开就改 */
  phoneBar?: { asks: ('comments' | 'send')[]; start?: 'edit' }
  onAsk?: (what: 'comments' | 'send') => void
  onPhone?: (state: PhoneState) => void
  /** 有没有还没送到服务器的改动（true / false 轮着来） */
  onDirty: (dirty: boolean) => void
  /** 断网了没有（ADR-0040）；连上、传好、重新打开以后是 null */
  onOffline: (state: OfflineState) => void
  /** 文件读好了；locked 是为什么只能看，能改是 null */
  onOpened?: (locked: 'viewer' | 'full' | null) => void
  /** 这个文件用不了编辑器（没装、太大、不认得）：外面换别的方式给人看 */
  onUnavailable?: () => void
  /** 没打开时放什么：正在打开，或者打不开（retry 再试一次） */
  status: (failed: unknown, retry: () => void) => ReactNode
}

/**
 * 在线编辑器（ADR-0039）：文档服务器在自己的域名上，这里只放一个 iframe，用 postMessage 把配置交给它、听它说改了没有。
 * 大家都关掉以后约 10 秒，服务器存成新的一版
 */
export function FileEditor({ ref, url, name, phone, phoneBar, onAsk, onPhone, onDirty, onOffline, onOpened, onUnavailable, status }: Props) {
  const { t, i18n } = useTranslation()
  const frame = useRef<HTMLIFrameElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [setup, setSetup] = useState<FileEditorSetup | null>(null)
  /** 编辑器的界面出来了 */
  const [shown, setShown] = useState(false)
  /** 文件也读好了，能改了 */
  const [opened, setOpened] = useState(false)
  const step = useRef(1)
  const [error, setError] = useState<unknown>(null)
  const dirty = useRef(onDirty)
  const tell = useRef({ onOpened, onUnavailable, onOffline, onAsk, onPhone, name })
  useEffect(() => {
    dirty.current = onDirty
    tell.current = { onOpened, onUnavailable, onOffline, onAsk, onPhone, name }
  })
  /** 断网了：改动在这台设备上的那一份；stored 是存下来了没有 */
  const away = useRef<{ held: HeldOffline; changedAt: number; stored: Promise<boolean> } | null>(null)
  const [offline, setOffline] = useState(false)
  /** 正在把断网时改的传上去：这几秒盖住编辑器，免得又打进去的字丢了 */
  const [sending, setSending] = useState(false)
  /** 正在准备打印：画到第几页了；failed 是没准备好 */
  const [printing, setPrinting] = useState<{ n: number; total: number } | 'failed' | null>(null)
  useEffect(() => {
    if (printing !== 'failed') return
    const timer = window.setTimeout(() => setPrinting(null), 6000)
    return () => window.clearTimeout(timer)
  }, [printing])

  const finished = useRef<(() => void) | null>(null)
  useImperativeHandle(ref, () => ({
    finish: async () => {
      if (!setup || !opened) return false
      await flush.current(setup)
      if (!away.current) return false
      await away.current.stored
      return true
    },
    run: (command) => {
      if (setup && opened) frame.current?.contentWindow?.postMessage({ type: 'office:do', value: command }, new URL(setup.url).origin)
    },
  }), [setup, opened])
  const flush = useRef((from: FileEditorSetup) => new Promise<void>((done) => {
    finished.current = done
    window.setTimeout(done, 1500)
    frame.current?.contentWindow?.postMessage({ type: 'office:finish' }, new URL(from.url).origin)
  }))
  // 关掉了、重新打开：没传完的留给 offlineEdits 传
  useEffect(() => () => {
    if (!away.current) return
    void away.current.held.release()
    away.current = null
    tell.current.onOffline(null)
  }, [url, attempt])

  // 手机还是电脑、深色浅色、语言：打开时是什么就是什么，改到一半不换
  const how = useRef({ mobile: phone, dark: document.documentElement.dataset.theme === 'dark', lang: i18n.language })
  const bar = useRef(phoneBar)
  const now = useRef<PhoneState>({ undo: false, editing: false })
  useEffect(() => {
    let left = false
    step.current = 1
    now.current = { undo: false, editing: false }
    tell.current.onPhone?.(now.current)
    openFileEditor(url, how.current).then(
      (made) => {
        if (left) return
        step.current = 2
        setSetup(made)
      },
      (e: unknown) => {
        if (left) return
        if (tell.current.onUnavailable && e instanceof ApiError && (e.code === 'editing_unavailable' || e.status === 413 || e.status === 415)) {
          tell.current.onUnavailable()
        } else setError(e)
      },
    )
    const timer = window.setTimeout(() => !left && setShown((ok) => {
      if (!ok) setError((old: unknown) => old ?? new EditorTimeout(step.current))
      return ok
    }), PATIENCE)
    return () => {
      left = true
      window.clearTimeout(timer)
    }
  }, [url, attempt])

  const retry = () => {
    setOffline(false)
    setSending(false)
    setSetup(null)
    setError(null)
    setShown(false)
    setOpened(false)
    setAttempt((n) => n + 1)
  }

  useEffect(() => {
    if (!setup) return
    const origin = new URL(setup.url).origin
    const listen = (e: MessageEvent) => {
      if (e.origin !== origin || !frame.current || e.source !== frame.current.contentWindow) return
      const { type, value } = (e.data ?? {}) as { type?: string; value?: unknown }
      if (type === 'office:ready') {
        step.current = 3
        frame.current.contentWindow!.postMessage({
          type: 'office:open', config: setup.config, print: printMode(how.current.mobile), ...(how.current.mobile && { phone: bar.current ?? { asks: [] } }),
        }, origin)
      } else if (type === 'office:app') setShown(true)
      // 出错时编辑器自己会在里面写原因，要看得见
      else if (type === 'office:opened' || type === 'office:error') {
        setShown(true)
        setOpened(true)
        if (type === 'office:opened') tell.current.onOpened?.(setup.locked ?? null)
      } else if (type === 'office:dirty') dirty.current(value === true)
      else if (type === 'office:finishing') finished.current?.()
      else if (type === 'office:phone') {
        now.current = { ...now.current, ...(value as Partial<PhoneState>) }
        tell.current.onPhone?.(now.current)
      } else if (type === 'office:ask') tell.current.onAsk?.(value as 'comments' | 'send')
      else if (type === 'office:outdated') retry()
      else if (type === 'office:print') {
        if (!(value instanceof ArrayBuffer)) return setPrinting('failed')
        printPdf(value, how.current.mobile, (n, total) => setPrinting({ n, total })).then(() => setPrinting(null), () => setPrinting('failed'))
      }
      else if (type === 'office:local') {
        const key = (setup.config.document as { key?: string } | undefined)?.key ?? ''
        away.current = {
          held: holdOffline({ url: url.replace(/\/editor$/, ''), name: tell.current.name, lang: how.current.lang, base: Number(key.slice(key.lastIndexOf('_') + 1)) }),
          changedAt: 0,
          stored: Promise.resolve(true),
        }
        setOffline(true)
        tell.current.onOffline('away')
      } else if (type === 'office:content' && away.current && typeof value === 'string') {
        const now = away.current
        now.changedAt = Date.now()
        now.stored = now.held.keep(value)
        void now.stored.then((ok) => !ok && away.current === now && tell.current.onOffline('unsaved'))
      }
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [setup, url])

  // 断网了：隔几秒看看连上没有。连上了、手停下来了，就把改的传上去，再打开最新的一版；没改过的直接重新打开
  useEffect(() => {
    if (!offline || !setup) return
    let left = false
    let busy = 0
    let timer = 0
    const again = () => {
      if (!left) timer = window.setTimeout(() => void check(), 3000)
    }
    const check = async () => {
      const now = away.current
      if (!now || left) return
      if (!navigator.onLine) return again()
      try {
        const state = await askOffline(now.held.edit)
        if (left) return
        if (!now.held.edit.content) {
          // 没改过：直接重新打开。先让正在打的那一格算打完，打了东西就按改过的来
          await flush.current(setup)
          if (left) return
          return now.held.edit.content ? again() : retry()
        }
        busy = state === 'busy' ? busy || Date.now() : 0
        const waited = busy > 0 && Date.now() - busy > BUSY_MS
        if (state === 'busy' && !waited) {
          tell.current.onOffline('waiting')
          return again()
        }
        if (Date.now() - now.changedAt < 2500) return again()
        setSending(true)
        tell.current.onOffline('sending')
        await flush.current(setup)
        await now.stored
        const made = await sendOffline(now.held.edit, waited)
        const { id, name: file } = now.held.edit
        await now.held.sent()
        if (left) return
        if (made.copied) noteOffline({ id, name: file, kind: 'copied', copy: made.name, mine: made.mine })
        retry()
      } catch (reason) {
        if (left) return
        setSending(false)
        tell.current.onOffline('away')
        // 传不了的（空间满了……）：说一声，改动还在这台设备上，编辑器接着能用
        if (!tryLater(reason)) return noteOffline({ id: now.held.edit.id, name: now.held.edit.name, kind: 'failed', error: reason })
        again()
      }
    }
    again()
    return () => {
      left = true
      window.clearTimeout(timer)
    }
  }, [offline, setup])

  return (
    <div className="file-pane-editor">
      {setup && !error && (
        <iframe ref={frame} key={attempt} src={setup.url + FRAME} title={i18n.t('openFile.editorFrame')}
          allow="clipboard-read; clipboard-write; fullscreen" />
      )}
      {sending && (
        <div className="file-pane-editor-wait is-sending">
          <div className="file-pane-status" role="status">
            <span className="file-pane-spinner" aria-hidden="true" />
            <strong>{t('offlineEdits.sending')}</strong>
          </div>
        </div>
      )}
      {printing && !sending && (
        <div className={`file-pane-editor-wait is-sending${printing === 'failed' ? ' is-note' : ''}`}>
          <div className="file-pane-status" role="status">
            {printing !== 'failed' && <span className="file-pane-spinner" aria-hidden="true" />}
            <strong>{printing === 'failed' ? t('openFile.printFailed') : t('openFile.printing', printing)}</strong>
          </div>
        </div>
      )}
      {(!shown || error !== null) && <div className="file-pane-editor-wait">{status(error, retry)}</div>}
    </div>
  )
}
