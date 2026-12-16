import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  open: boolean
  onClose: () => void
  /** left：从左边滑出的抽屉（头像菜单）；bottom：从底部升起的操作列表（团队的 ⋯） */
  side: 'left' | 'bottom'
  /** 读屏软件念的名字 */
  label: string
  /** 再加的 class（相册面板要自己的高度） */
  className?: string
  children: ReactNode
}

/**
 * 手机上的弹出层。和 ui/Dialog.tsx 一样用原生 <dialog>：自带焦点限制、Esc 关闭，关闭后焦点回到打开它的按钮。
 * 点背景也关
 */
export function Sheet({ open, onClose, side, label, className, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)

  // 每次画完都对一下：浏览器自己关掉了（Esc、返回键）而外面还以为开着时，外面再点「打开」也能重新打开
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    }
    if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  })

  return (
    <dialog
      ref={ref}
      className={`sheet sheet-${side}${className ? ` ${className}` : ''}`}
      aria-label={label}
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      {open && (
        <div className="sheet-body">
          {side === 'bottom' && <span className="sheet-handle" aria-hidden="true" />}
          {children}
        </div>
      )}
    </dialog>
  )
}
