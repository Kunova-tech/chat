import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { CheckIcon, ChevronDownIcon } from './icons'

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'role' | 'type'> {
  label: string
  hint?: ReactNode
  error?: string
  value: string
  /** 现成的选项；输入框里可以照样写一个不在里面的新值 */
  options: string[]
  onChange: (value: string) => void
}

const GAP = 6
const MAX_HEIGHT = 240

/** 让 fixed 定位改按它来算的那层弹窗（有 transform、filter、backdrop-filter 的 <dialog>）；没有就是整个窗口 */
function framing(el: HTMLElement): HTMLElement | null {
  const dialog = el.closest('dialog')
  if (!dialog) return null
  const s = getComputedStyle(dialog)
  const makesFrame = [s.transform, s.filter, s.backdropFilter, s.getPropertyValue('-webkit-backdrop-filter')].some(
    (v) => v && v !== 'none',
  )
  return makesFrame ? dialog : null
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * 「可选可填」的输入框（combobox）：像文本框一样随便写，点一下或按下箭头弹出现成的选项，
 * 边打字边按输入的内容筛选。选项列表的样子和 SelectMenu 一样，用 fixed 定位贴着输入框，
 * 不会被弹窗或滚动区域裁掉；下面放不下就往上弹。
 * 键盘：上下键移动、Enter 选中（没有选中的就照常提交表单）、Esc 先关列表（列表没开时才轮到弹窗）。
 * 焦点一直在输入框里，列表靠 aria-activedescendant 告诉读屏现在指着哪一项
 */
export function ComboField({ label, hint, error, id, value, options, onChange, ...rest }: Props) {
  const { t } = useTranslation()
  const fallbackId = useId()
  const inputId = id ?? fallbackId
  const listId = `${inputId}-list`
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined
  const [open, setOpen] = useState(false)
  // 打过字以后才按输入的内容筛选；只是点开或按箭头时看全部
  const [typed, setTyped] = useState(false)
  const [active, setActive] = useState(-1)
  const [style, setStyle] = useState<CSSProperties>({})
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const query = value.trim().toLowerCase()
  const shown = typed && query ? options.filter((o) => o.toLowerCase().includes(query)) : options
  // 已经打成了某个现成的选项，就不再弹列表挡着下面的东西
  const listOpen = open && shown.length > 0 && !(typed && options.some((o) => same(o, value)))
  const current = listOpen && active < shown.length ? active : -1

  const place = () => {
    const field = input.current
    const rect = field?.getBoundingClientRect()
    if (!field || !rect) return
    // 在弹窗里：弹窗有毛玻璃（backdrop-filter），fixed 的列表就按弹窗定位、超出弹窗的部分被切掉。
    // 所以位置从弹窗的左上角算，能放的地方也只到弹窗的上下边
    const frame = framing(field)
    const box = frame?.getBoundingClientRect()
    const origin = frame && box
      ? { x: box.left + frame.clientLeft - frame.scrollLeft, y: box.top + frame.clientTop - frame.scrollTop }
      : { x: 0, y: 0 }
    const top = frame && box ? box.top + frame.clientTop : 0
    const bottom = frame && box ? top + frame.clientHeight : window.innerHeight
    const full = Math.min(list.current?.scrollHeight ?? 0, MAX_HEIGHT)
    const below = bottom - rect.bottom - GAP - 8
    const above = rect.top - top - GAP - 8
    // 下面放得下就往下；放不下往空间大的那边，再按能放的高度缩短（列表自己滑）
    const up = below < full && above > below
    const height = Math.max(Math.min(full, up ? above : below), 0)
    setStyle({
      left: rect.left - origin.x,
      width: rect.width,
      top: (up ? rect.top - GAP - height : rect.bottom + GAP) - origin.y,
      maxHeight: height || undefined,
    })
  }

  // 打开或选项变了先量好位置再显示，避免闪一下
  useLayoutEffect(() => {
    if (listOpen) place()
  }, [listOpen, shown.length])

  useEffect(() => {
    if (!listOpen) return
    // 页面滚动或窗口大小变了：列表跟着输入框挪；输入框滚出屏幕才关掉（和 SelectMenu 一样）
    const onMove = (e: Event) => {
      if (e.target instanceof Node && list.current?.contains(e.target)) return
      const rect = input.current?.getBoundingClientRect()
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) setOpen(false)
      else place()
    }
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [listOpen])

  // 键盘移动时让指着的那一项露出来
  useEffect(() => {
    if (current >= 0) document.getElementById(`${listId}-${current}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [current, listId])

  const choose = (option: string) => {
    onChange(option)
    setOpen(false)
    setActive(-1)
    input.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (options.length === 0) return
      e.preventDefault()
      const down = e.key === 'ArrowDown'
      if (!listOpen) {
        setTyped(false)
        setOpen(true)
        setActive(down ? 0 : options.length - 1)
      } else {
        setActive(current < 0 ? (down ? 0 : shown.length - 1) : (current + (down ? 1 : -1) + shown.length) % shown.length)
      }
    } else if (e.key === 'Enter' && current >= 0) {
      e.preventDefault()
      choose(shown[current])
    } else if (e.key === 'Escape' && listOpen) {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="field-control">
        <input
          {...rest}
          id={inputId}
          className={options.length > 0 ? 'input input-with-action' : 'input'}
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          ref={input}
          value={value}
          onChange={(e) => {
            onChange(e.target.value)
            setTyped(true)
            setActive(-1)
            setOpen(true)
          }}
          onClick={() => {
            if (!open) {
              setTyped(false)
              setOpen(true)
            }
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        {options.length > 0 && (
          <ChevronDownIcon width={15} height={15} className="combo-chevron" aria-hidden="true" />
        )}
        {listOpen && (
          <ul
            ref={list}
            id={listId}
            className="select-menu-list combo-list"
            role="listbox"
            aria-label={t('common.suggestions')}
            style={style}
          >
            {shown.map((o, i) => (
              <li
                key={o}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={same(o, value)}
                className={i === current ? 'is-active' : undefined}
                // 不让输入框丢掉焦点（丢了焦点列表就关了，点击就落空）
                onMouseDown={(e) => e.preventDefault()}
                onPointerEnter={() => setActive(i)}
                onClick={() => choose(o)}
              >
                <span className="select-menu-text">
                  <span className="select-menu-label">{o}</span>
                </span>
                {same(o, value) && <CheckIcon width={16} height={16} className="select-menu-check" />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {error ? (
        <p className="field-error" id={`${inputId}-error`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="field-hint" id={`${inputId}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  )
}
