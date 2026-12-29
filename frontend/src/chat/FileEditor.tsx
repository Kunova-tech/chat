import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { openFileEditor, type FileEditorSetup } from '../api/fileVersions'
import { EditorTimeout } from './useFileEditing'

/** 编辑器外框 deploy/office/editor.html 改了就加一：浏览器会一直缓存它 */
const FRAME = '/web-apps/apps/api/documents/chat/editor.html?v=2'
/** 这么久编辑器的界面还没出来就说打不开（网慢时第一次要下载十几 MB） */
const PATIENCE = 90_000

export interface FileEditorHandle {
  /** 要关了：正在打的那一格先算打完。编辑器收到了（或者等不到）就好 */
  finish: () => Promise<void>
}

interface Props {
  ref?: Ref<FileEditorHandle>
  /** 打开编辑器的接口：/api/files/<id>/editor 或 /api/drive/items/<id>/editor */
  url: string
  phone: boolean
  /** 有没有还没送到服务器的改动（true / false 轮着来） */
  onDirty: (dirty: boolean) => void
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
export function FileEditor({ ref, url, phone, onDirty, onOpened, onUnavailable, status }: Props) {
  const { i18n } = useTranslation()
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
  const tell = useRef({ onOpened, onUnavailable })
  useEffect(() => {
    dirty.current = onDirty
    tell.current = { onOpened, onUnavailable }
  })

  const finished = useRef<(() => void) | null>(null)
  useImperativeHandle(ref, () => ({
    finish: () => new Promise((done) => {
      if (!setup || !opened) return done()
      finished.current = done
      window.setTimeout(done, 1500)
      frame.current?.contentWindow?.postMessage({ type: 'office:finish' }, new URL(setup.url).origin)
    }),
  }), [setup, opened])

  // 手机还是电脑、深色浅色、语言：打开时是什么就是什么，改到一半不换
  const how = useRef({ mobile: phone, dark: document.documentElement.dataset.theme === 'dark', lang: i18n.language })
  useEffect(() => {
    let left = false
    step.current = 1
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
        frame.current.contentWindow!.postMessage({ type: 'office:open', config: setup.config }, origin)
      } else if (type === 'office:app') setShown(true)
      // 出错时编辑器自己会在里面写原因，要看得见
      else if (type === 'office:opened' || type === 'office:error') {
        setShown(true)
        setOpened(true)
        if (type === 'office:opened') tell.current.onOpened?.(setup.locked ?? null)
      } else if (type === 'office:dirty') dirty.current(value === true)
      else if (type === 'office:finishing') finished.current?.()
      else if (type === 'office:outdated') retry()
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [setup])

  return (
    <div className="file-pane-editor">
      {setup && !error && (
        <iframe ref={frame} key={attempt} src={setup.url + FRAME} title={i18n.t('openFile.editorFrame')}
          allow="clipboard-read; clipboard-write; fullscreen" />
      )}
      {(!shown || error !== null) && <div className="file-pane-editor-wait">{status(error, retry)}</div>}
    </div>
  )
}
