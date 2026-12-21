import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { useBackClose } from '../native/backStack'
import { CheckIcon, ChevronDownIcon } from './icons'
import { popupFrame } from './popupFrame'

export interface SelectOption<T extends string> {
  value: T
  label: string
  /** 选项下面一行小字，说明这个选项是什么意思 */
  hint?: string
  /** 不能选时写原因，显示在选项下面 */
  disabledReason?: string
  /** 按钮和选项前面的小圆点颜色（CSS 颜色或变量） */
  dot?: string
}

interface Props<T extends string> {
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  /** 给读屏用的名字，例如「修改 王芳 的角色」 */
  label: string
  disabled?: boolean
  className?: string
  /** 换掉按钮里的内容（例如只放一个图标）；不给就显示当前选项 */
  trigger?: ReactNode
  /** 按钮的提示文字 */
  title?: string
}

const GAP = 6
const MENU_WIDTH = 264

/**
 * 代替原生 <select> 的下拉菜单：按钮 + 弹出的选项列表（listbox）。
 * 列表用 fixed 定位贴着按钮，不会被表格或滚动区域裁掉；下面放不下就往上弹。
 * 键盘：上下键移动、Enter 或空格选、Esc 关闭并回到按钮、Home / End 到头尾。
 */
export function SelectMenu<T extends string>({ value, options, onChange, label, disabled, className, trigger, title }: Props<T>) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [style, setStyle] = useState<CSSProperties>({})
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const id = useId()
  const current = options.find((o) => o.value === value) ?? options[0]
  // 安卓返回键先收起列表
  useBackClose(open, () => setOpen(false), list)
  const enabled = (i: number) => !options[i]?.disabledReason

  const place = () => {
    const field = button.current
    const rect = field?.getBoundingClientRect()
    if (!field || !rect) return
    // 在毛玻璃弹窗里 fixed 按弹窗算：坐标从弹窗左上角算，能放的地方只到弹窗的边
    const frame = popupFrame(field)
    // 量的是整个列表的高度（已经限过高、在滚的也算全部）
    const full = list.current ? list.current.scrollHeight + 2 : 0
    const below = frame.bottom - rect.bottom
    const up = below < full + GAP + 8 && rect.top - frame.top > below
    // 两边都放不下（矮的弹窗里选项多）：限高、列表自己滚，不会被弹窗的边裁掉
    const room = Math.max(0, (up ? rect.top - frame.top : below) - GAP - 8)
    const height = Math.min(full, room)
    const left = Math.max(frame.left + 8, Math.min(rect.left, frame.right - MENU_WIDTH - 8)) - frame.origin.x
    const top = (up ? rect.top - GAP - height : rect.bottom + GAP) - frame.origin.y
    setStyle({ left, top, maxHeight: room, overflowY: 'auto', boxSizing: 'border-box' })
  }

  // 打开时先量好位置再显示，避免闪一下
  useLayoutEffect(() => {
    if (open) place()
  }, [open])

  useEffect(() => {
    if (!open) return
    // 不让浏览器为了露出菜单去滚动：位置可能还没算好，一滚动下面的 onMove 就把刚打开的菜单关掉了
    list.current?.focus({ preventScroll: true })
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!list.current?.contains(target) && !button.current?.contains(target)) setOpen(false)
    }
    // 页面滚动或窗口大小变了：菜单跟着按钮挪；按钮滚出屏幕才关掉。
    // 不能一滚就关：刚滚完马上点（滚轮的惯性、弹窗里滚到按钮再点），滚动事件会晚一帧到，刚打开的菜单就没了
    const onMove = (e: Event) => {
      if (e.target instanceof Node && list.current?.contains(e.target)) return
      const rect = button.current?.getBoundingClientRect()
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) setOpen(false)
      else place()
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [open])

  // 列表在滚的时候，键盘移到的那项要露出来
  useEffect(() => {
    if (open) (list.current?.children[active] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active])

  const show = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }

  const close = () => {
    setOpen(false)
    button.current?.focus()
  }

  const choose = (i: number) => {
    if (!enabled(i)) return
    if (options[i].value !== value) onChange(options[i].value)
    close()
  }

  const step = (from: number, dir: 1 | -1) => {
    for (let n = 1; n <= options.length; n++) {
      const i = (from + dir * n + options.length) % options.length
      if (enabled(i)) return i
    }
    return from
  }

  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      show()
    }
  }

  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => step(a, e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      setActive(e.key === 'Home' ? step(options.length - 1, 1) : step(0, -1))
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      choose(active)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className={trigger ? className : ['select-menu', className].filter(Boolean).join(' ')}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={options.some((o) => o.value === value) ? `${label} ${current.label}` : label}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onButtonKey}
      >
        {trigger ?? (
          <>
            <Dot color={current.dot} />
            <span className="select-menu-value">{current.label}</span>
            <ChevronDownIcon width={15} height={15} className="select-menu-chevron" />
          </>
        )}
      </button>
      {open && (
        <ul
          ref={list}
          id={`${id}-list`}
          className="select-menu-list"
          role="listbox"
          aria-label={label}
          aria-activedescendant={`${id}-${active}`}
          tabIndex={-1}
          style={{ ...style, width: MENU_WIDTH }}
          onKeyDown={onListKey}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabledReason ? true : undefined}
              className={i === active ? 'is-active' : undefined}
              onPointerEnter={() => enabled(i) && setActive(i)}
              onClick={() => choose(i)}
            >
              <Dot color={o.dot} />
              <span className="select-menu-text">
                <span className="select-menu-label">{o.label}</span>
                {(o.disabledReason ?? o.hint) && <span className="select-menu-hint">{o.disabledReason ?? o.hint}</span>}
              </span>
              {o.value === value && <CheckIcon width={16} height={16} className="select-menu-check" />}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function Dot({ color }: { color?: string }): ReactNode {
  if (!color) return null
  return <span className="select-menu-dot" style={{ background: color }} aria-hidden="true" />
}
