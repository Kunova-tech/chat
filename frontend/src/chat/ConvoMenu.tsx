import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBackClose } from '../native/backStack'
import { CheckIcon } from '../ui/icons'

export interface ConvoMenuItem {
  key: string
  label: string
  disabled?: boolean
  /** 有风险的项（撤回）：红色 */
  danger?: boolean
  /** 左边的线条图标 */
  icon?: ReactNode
  /** 鼠标停在这一项上时的说明（读屏也会念） */
  hint?: string
  /** 几个里选一个的菜单项：有这个字段就是 menuitemradio，true 的在右边打勾 */
  checked?: boolean
  /** 这一项前面画一条分隔线（和上一组分开） */
  separated?: boolean
  /** 这一项前面放一行小标题（不能选中），上面带分隔线 */
  section?: string
  /** 自己画这一行里面的内容（比如名片），代替图标和文字；label 当读屏的名字 */
  content?: ReactNode
  onSelect: () => void
}

interface Props {
  /** 菜单左上角的位置（鼠标点的地方）；alignRight 时 x 是菜单的右边缘（⋯ 按钮的右边） */
  x: number
  y: number
  alignRight?: boolean
  /** y 是菜单的下边缘：从按钮往上弹 */
  above?: boolean
  label: string
  /** 给菜单加个样式名（比如定宽） */
  className?: string
  items: ConvoMenuItem[]
  /** 菜单最上面的一行（消息右键菜单的常用表情，像 Teams）；不在上下键的顺序里 */
  header?: ReactNode
  /** 菜单挂在哪里，默认 body。在打开的 <dialog>（看大图）里要挂进那个弹窗，不然被弹窗盖住、点不到 */
  container?: Element
  /** restoreFocus：是不是要把焦点还给原来那一项（点到别处关掉时不用） */
  onClose: (restoreFocus: boolean) => void
}

/** 菜单刚打开的这段时间里的滚轮不算（见下面） */
const SETTLE_MS = 200

/**
 * 会话列表项的右键菜单（role="menu"）。上下键移动（跳过灰的）、Home / End 到头尾、Esc 关掉并让焦点回到那一项。
 * 放在 body 下面，免得被列表的滚动区域裁掉，也不受拖动时的 transform 影响。
 */
export function ConvoMenu({ x, y, alignRight = false, above = false, label, className, items, header, container, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const [style, setStyle] = useState<CSSProperties>({ left: x, top: y, opacity: 0 })
  const enabled = (i: number) => !items[i]?.disabled
  // 安卓返回键先关菜单
  useBackClose(true, () => onClose(false), menu)

  // 先量好大小，再贴着点的位置显示；靠右、靠下放不下就往里挪。
  // 量之前用透明藏起来，不能用 visibility:hidden：浏览器不让隐藏的元素拿焦点，菜单就收不到键盘了
  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect()
    const width = box?.width ?? 0
    const height = box?.height ?? 0
    const left = alignRight ? x - width : x
    setStyle({
      left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(above ? y - height : y, window.innerHeight - height - 8)),
    })
  }, [x, y, alignRight, above])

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
    // 人自己滚（滚轮、触控板）才关；手指滚动、拖滚动条先会按下，上面那句就关了。
    // 列表自己动的不关：别人发来消息、图片撑高了，不然正要点「回复」菜单就没了。
    // 刚打开的一小会儿也不算：滚着的时候点右键，滚轮还有余劲
    const opened = performance.now()
    const onWheel = (e: WheelEvent) => {
      if (performance.now() - opened > SETTLE_MS && !menu.current?.contains(e.target as Node)) away()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('wheel', onWheel, { capture: true, passive: true })
    window.addEventListener('resize', away)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('wheel', onWheel, true)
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
    <div
      ref={menu}
      className={className ? `convo-menu ${className}` : 'convo-menu'}
      role="menu"
      aria-label={label}
      style={style}
      onKeyDown={onKey}
    >
      {header}
      {items.map((item, i) => (
        <Fragment key={item.key}>
          {item.section && (
            <div className="convo-menu-section" role="presentation">
              {item.section}
            </div>
          )}
          <button
            ref={(el) => {
              buttons.current[i] = el
            }}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            aria-label={item.content ? item.label : undefined}
            title={item.hint}
            className={`${item.danger ? 'is-danger' : ''}${item.separated ? ' has-separator' : ''}${item.content ? ' is-card' : ''}`.trim() || undefined}
            tabIndex={-1}
            disabled={item.disabled}
            onClick={(e) => {
              // 键盘（回车 / 空格，detail 为 0）选的才把焦点送回打开菜单的按钮；鼠标点的送回去会带上键盘焦点框，
              // 消息上的工具条就一直挂着不消失
              onClose(e.detail === 0)
              item.onSelect()
            }}
          >
            {item.content ?? (
              <>
                {item.icon}
                <span className="convo-menu-label">{item.label}</span>
              </>
            )}
            {item.checked && <CheckIcon className="convo-menu-check" />}
          </button>
        </Fragment>
      ))}
    </div>,
    container ?? document.body,
  )
}
