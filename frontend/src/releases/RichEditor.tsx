import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { ClearFormatIcon, LinkIcon, ListBulletIcon, ListNumberIcon, QuoteIcon } from '../ui/icons'
import { cleanHtml, htmlOf, plainText, safeLink } from './richText'

const MARKS = ['bold', 'italic', 'underline', 'strikeThrough', 'insertOrderedList', 'insertUnorderedList'] as const
type Mark = (typeof MARKS)[number]
const FACES: Record<Mark, ReactNode> = {
  bold: <b>B</b>,
  italic: <i>I</i>,
  underline: <u>U</u>,
  strikeThrough: <s>S</s>,
  insertOrderedList: <ListNumberIcon />,
  insertUnorderedList: <ListBulletIcon />,
}

function Tool({ name, onClick, pressed, children }: { name: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  const label = t(`updates.format.${name}` as 'updates.format.link')
  return (
    // 按下时不把光标从编辑器里拿走
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {children}
    </button>
  )
}

/** 看不见的一个字：换成列表前放在光标那里，换完找回来 */
const MARK = '\u200b'

/** 换成列表时浏览器会把光标挪到别处（空行上尤其）：先在光标处放个记号，换完回到记号那里再删掉它 */
function toggleList(box: HTMLElement, command: string) {
  const selection = getSelection()
  if (!selection?.isCollapsed) {
    document.execCommand(command)
    return
  }
  document.execCommand('insertText', false, MARK)
  document.execCommand(command)
  const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const at = node.textContent?.indexOf(MARK) ?? -1
    if (at < 0) continue
    selection.setBaseAndExtent(node, at, node, at + 1)
    document.execCommand('delete')
    return
  }
}

/**
 * 写正文的编辑器：标题、粗体、斜体、下划线、删除线、编号和项目列表、引用、链接、清除格式。
 * 用浏览器自带的 contentEditable；交出去的内容都过一遍 richText.tsx 的单子。粘贴只要字。
 * value 只在出现时读一次，换一份内容要换 key
 */
export function RichEditor({ value, onChange, label, placeholder }: {
  value: string
  onChange: (html: string) => void
  label: string
  placeholder: string
}) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  /** 光标离开编辑器（去填链接、点下拉）之前在哪 */
  const range = useRef<Range | null>(null)
  const first = useRef(value)
  const [empty, setEmpty] = useState(() => !plainText(value))
  const [on, setOn] = useState<{ block: 'p' | 'h3'; marks: Mark[] }>({ block: 'p', marks: [] })
  const [link, setLink] = useState<string | null>(null)
  const [badLink, setBadLink] = useState(false)

  useEffect(() => {
    if (box.current) box.current.innerHTML = cleanHtml(first.current)
    // 回车出来的是段落，不是 div
    document.execCommand?.('defaultParagraphSeparator', false, 'p')
  }, [])

  // 光标在哪：记下来，工具栏上亮着现在是什么格式
  useEffect(() => {
    const look = () => {
      const selection = getSelection()
      const node = selection?.anchorNode
      if (!selection?.rangeCount || !node || !box.current?.contains(node)) return
      range.current = selection.getRangeAt(0).cloneRange()
      const at = node instanceof Element ? node : node.parentElement
      setOn({ block: at?.closest('h3') ? 'h3' : 'p', marks: MARKS.filter((m) => document.queryCommandState?.(m) && !(m === 'underline' && at?.closest('a'))) })
    }
    document.addEventListener('selectionchange', look)
    return () => document.removeEventListener('selectionchange', look)
  }, [])

  const changed = () => {
    const html = box.current ? htmlOf(box.current) : ''
    // 只剩一个空列表时提示字也不能盖在圆点上
    setEmpty(!plainText(html) && !box.current?.querySelector('li'))
    onChange(html)
  }

  /** 光标回到编辑器里原来的地方，再做 */
  const run = (command: string, argument?: string) => {
    const el = box.current
    if (!el) return
    if (document.activeElement !== el) {
      el.focus()
      if (range.current) {
        const selection = getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range.current)
      }
    }
    if (command.endsWith('List')) toggleList(el, command)
    else document.execCommand(command, false, argument)
    changed()
  }

  const applyLink = () => {
    const href = (link ?? '').trim()
    if (!safeLink(href)) {
      setBadLink(true)
      return
    }
    setLink(null)
    if (range.current && !range.current.collapsed) run('createLink', href)
    else run('insertHTML', cleanHtml(`<a href="${href.replace(/"/g, '%22')}">${href.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`))
  }

  return (
    <div className="rich-editor">
      <div className="rich-tools" role="toolbar" aria-label={t('updates.format.toolbar')}>
        <select aria-label={t('updates.format.style')} value={on.block} onChange={(e) => run('formatBlock', e.target.value)}>
          <option value="p">{t('updates.format.p')}</option>
          <option value="h3">{t('updates.format.h3')}</option>
        </select>
        {MARKS.map((m) => (
          <Tool key={m} name={m} pressed={on.marks.includes(m)} onClick={() => run(m)}>
            {FACES[m]}
          </Tool>
        ))}
        <Tool name="quote" onClick={() => run('formatBlock', 'blockquote')}>
          <QuoteIcon />
        </Tool>
        <Tool
          name="link"
          pressed={link !== null}
          onClick={() => {
            setBadLink(false)
            setLink(link === null ? 'https://' : null)
          }}
        >
          <LinkIcon />
        </Tool>
        <Tool
          name="clear"
          onClick={() => {
            run('removeFormat')
            run('unlink')
            run('formatBlock', 'p')
          }}
        >
          <ClearFormatIcon />
        </Tool>
      </div>
      {link !== null && (
        <div className="rich-link">
          <input
            className="input"
            autoFocus
            value={link}
            aria-label={t('updates.format.address')}
            aria-invalid={badLink}
            onChange={(e) => {
              setBadLink(false)
              setLink(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                applyLink()
              }
              if (e.key === 'Escape') {
                // 只收起这一行，不关整个弹窗
                e.preventDefault()
                e.stopPropagation()
                setLink(null)
              }
            }}
          />
          <Button size="small" variant="quiet" onClick={applyLink}>
            {t('updates.format.apply')}
          </Button>
          {badLink && <p className="field-error" role="alert">{t('updates.format.badLink')}</p>}
        </div>
      )}
      <div
        ref={box}
        className={`rich-area rich-text${empty ? ' is-empty' : ''}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        data-placeholder={placeholder}
        onInput={changed}
        onPaste={(e) => {
          e.preventDefault()
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
        }}
        onDrop={(e) => e.preventDefault()}
      />
    </div>
  )
}
