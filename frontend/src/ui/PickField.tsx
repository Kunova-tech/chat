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
    const rect = box.current?.getBoundingClientRect()
    if (!rect) return
    const height = list.current?.offsetHeight ?? 0
    const below = window.innerHeight - rect.bottom
    const up = below < height + GAP + 8 && rect.top > below
    const left = Math.max(0, rect.left)
    setStyle(
      up
        ? { left, width: rect.width, bottom: window.innerHeight - rect.top + GAP }
        : { left, width: rect.width, top: rect.bottom + GAP },
    )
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
