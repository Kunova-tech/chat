import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { CheckIcon, ChevronDownIcon } from './icons'

interface Props {
  label: string
  hint?: ReactNode
  error?: string
  /** 选中的值；'' 是没选 */
  value: string
  /** 能选的值（不能自己打新的） */
  options: string[]
  onChange: (value: string) => void
  /** 没选时框里的灰字，也是列表第一项「不选」的文字（选它就清空） */
  placeholder: string
  disabled?: boolean
  id?: string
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

/**
 * 「只能选、不能打字」的表单下拉（比如部门）：长得和输入框一样，有标签、提示、错误，点一下弹出选项列表，
 * 第一项是「不选」。列表的样子和 SelectMenu 一样，用 fixed 定位贴着框，不会被弹窗或滚动区域裁掉；下面放不下就往上弹。
 * 键盘：上下键、Enter、空格打开或移动；Enter、空格选中；Esc 先关列表（列表没开时才轮到弹窗）；Tab 照常走开。
 * 焦点一直在框上，列表靠 aria-activedescendant 告诉读屏现在指着哪一项
 */
export function PickField({ label, hint, error, value, options, onChange, placeholder, disabled, id }: Props) {
  const fallbackId = useId()
  const fieldId = id ?? fallbackId
  const listId = `${fieldId}-list`
  const labelId = `${fieldId}-label`
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined
  // 列表第一项是「不选」（值是空的）
  const items = ['', ...options]
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [style, setStyle] = useState<CSSProperties>({})
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const place = () => {
    const field = box.current
    const rect = field?.getBoundingClientRect()
    if (!field || !rect) return
    // 在弹窗里：弹窗有毛玻璃（backdrop-filter），fixed 的列表就按弹窗定位、超出弹窗的部分被切掉。
    // 所以位置从弹窗的左上角算，能放的地方也只到弹窗的上下边
    const frame = framing(field)
    const frameBox = frame?.getBoundingClientRect()
    const origin = frame && frameBox
      ? { x: frameBox.left + frame.clientLeft - frame.scrollLeft, y: frameBox.top + frame.clientTop - frame.scrollTop }
      : { x: 0, y: 0 }
    const top = frame && frameBox ? frameBox.top + frame.clientTop : 0
    const bottom = frame && frameBox ? top + frame.clientHeight : window.innerHeight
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
    if (open) place()
  }, [open, items.length])

  useEffect(() => {
    if (!open) return
    // 页面滚动或窗口大小变了：列表跟着框挪；框滚出屏幕才关掉（和 SelectMenu 一样）
    const onMove = (e: Event) => {
      if (e.target instanceof Node && list.current?.contains(e.target)) return
      const rect = box.current?.getBoundingClientRect()
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) setOpen(false)
      else place()
    }
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [open])

  // 键盘移动时让指着的那一项露出来
  useEffect(() => {
    if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active, listId])

  const show = () => {
    if (disabled) return
    setActive(Math.max(0, items.indexOf(value)))
    setOpen(true)
  }

  const choose = (option: string) => {
    onChange(option)
    setOpen(false)
    box.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) show()
      else setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
    } else if (e.key === 'Home' && open) {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End' && open) {
      e.preventDefault()
      setActive(items.length - 1)
    } else if (e.key === 'Enter' || e.key === ' ') {
      // 关着的时候 Enter 也是打开，不交表单
      e.preventDefault()
      if (open) choose(items[active])
      else show()
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div className="field">
      <span className="field-label" id={labelId}>
        {label}
      </span>
      <div className="field-control">
        <div
          id={fieldId}
          ref={box}
          className={`input input-with-action pick-field${value ? '' : ' is-empty'}${disabled ? ' is-disabled' : ''}`}
          role="combobox"
          tabIndex={disabled ? -1 : 0}
          aria-labelledby={labelId}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-disabled={disabled || undefined}
          aria-describedby={describedBy}
          onClick={() => (open ? setOpen(false) : show())}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        >
          {value || placeholder}
        </div>
        <ChevronDownIcon width={15} height={15} className="combo-chevron" aria-hidden="true" />
        {open && (
          <ul ref={list} id={listId} className="select-menu-list combo-list" role="listbox" aria-labelledby={labelId} style={style}>
            {items.map((o, i) => (
              <li
                key={o || '-'}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={o === value}
                className={`${i === active ? 'is-active' : ''}${o ? '' : ' pick-field-none'}`.trim() || undefined}
                // 不让框丢掉焦点（丢了焦点列表就关了，点击就落空）
                onMouseDown={(e) => e.preventDefault()}
                onPointerEnter={() => setActive(i)}
                onClick={() => choose(o)}
              >
                <span className="select-menu-text">
                  <span className="select-menu-label">{o || placeholder}</span>
                </span>
                {o === value && <CheckIcon width={16} height={16} className="select-menu-check" />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {error ? (
        <p className="field-error" id={`${fieldId}-error`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="field-hint" id={`${fieldId}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  )
}
