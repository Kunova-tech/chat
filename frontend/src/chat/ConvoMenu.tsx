import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

export interface ConvoMenuItem {
  key: string
  label: string
  disabled?: boolean
  /** 有风险的项（撤回）：红色 */
  danger?: boolean
  onSelect: () => void
}

interface Props {
  /** 菜单左上角的位置（鼠标点的地方） */
  x: number
  y: number
  label: string
  items: ConvoMenuItem[]
  /** restoreFocus：是不是要把焦点还给原来那一项（点到别处关掉时不用） */
  onClose: (restoreFocus: boolean) => void
}

/**
 * 会话列表项的右键菜单（role="menu"）。上下键移动（跳过灰的）、Home / End 到头尾、Esc 关掉并让焦点回到那一项。
 * 放在 body 下面，免得被列表的滚动区域裁掉，也不受拖动时的 transform 影响。
 */
export function ConvoMenu({ x, y, label, items, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const [style, setStyle] = useState<CSSProperties>({ left: x, top: y, opacity: 0 })
  const enabled = (i: number) => !items[i]?.disabled

  // 先量好大小，再贴着点的位置显示；靠右、靠下放不下就往里挪。
  // 量之前用透明藏起来，不能用 visibility:hidden：浏览器不让隐藏的元素拿焦点，菜单就收不到键盘了
  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect()
    const width = box?.width ?? 0
    const height = box?.height ?? 0
    setStyle({
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    })
  }, [x, y])

  const focusAt = (i: number) => buttons.current[i]?.focus({ preventScroll: true })
  const step = (from: number, dir: 1 | -1) => {
    for (let n = 1; n <= items.length; n++) {
      const i = (from + dir * n + items.length) % items.length
      if (enabled(i)) return i
    }
    return from
  }

  useEffect(() => {
    focusAt(step(-1, 1))
    const onDown = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) onClose(false)
    }
    const away = () => onClose(false)
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', away, true)
    window.addEventListener('resize', away)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', away, true)
      window.removeEventListener('resize', away)
    }
    // 只在打开时跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const current = buttons.current.findIndex((b) => b === document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      focusAt(step(current, e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      focusAt(e.key === 'Home' ? step(items.length - 1, 1) : step(0, -1))
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose(true)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      onClose(true)
    }
  }

  return createPortal(
    <div ref={menu} className="convo-menu" role="menu" aria-label={label} style={style} onKeyDown={onKey}>
      {items.map((item, i) => (
        <button
          key={item.key}
          ref={(el) => {
            buttons.current[i] = el
          }}
          type="button"
          role="menuitem"
          className={item.danger ? 'is-danger' : undefined}
          tabIndex={-1}
          disabled={item.disabled}
          onClick={() => {
            onClose(true)
            item.onSelect()
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  )
}
