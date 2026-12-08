import { useEffect, useId, useRef, type ReactNode } from 'react'

interface Props {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  /** 页脚按钮 */
  actions?: ReactNode
  /** 宽一些的弹窗（里面放表格时用，比如团队成员） */
  wide?: boolean
  /** 再加一个样式类（日历的弹窗在手机上是整屏） */
  className?: string
  /** 打开时焦点放在哪：默认是里面第一个能聚焦的东西；'dialog' 放在弹窗本身（第一个是链接这类不该被框起来的东西时用） */
  initialFocus?: 'dialog'
}

/**
 * 用原生 <dialog>：自带焦点限制和 Esc 关闭，关闭后焦点回到打开它的按钮。
 */
export function Dialog({ open, title, onClose, children, actions, wide, className, initialFocus }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  // 弹窗里再开弹窗时（管理员在成员弹窗里加人），每个标题要有自己的 id，不然里面那个弹窗的名字会变成外面的
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal?.()
      if (initialFocus === 'dialog') dialog.focus()
    }
    if (!open && dialog.open) dialog.close?.()
  }, [open, initialFocus])

  return (
    <dialog
      ref={ref}
      className={[wide ? 'dialog dialog-wide' : 'dialog', className].filter(Boolean).join(' ')}
      aria-labelledby={titleId}
      tabIndex={initialFocus === 'dialog' ? -1 : undefined}
      // React 里 close 事件会从里面的弹窗冒到外面的弹窗：只认自己的，不然关掉里面那个，外面的也跟着关了
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      {open && (
        <div className="dialog-body">
          <h2 id={titleId} className="dialog-title">
            {title}
          </h2>
          {children}
          {actions && <div className="dialog-actions">{actions}</div>}
        </div>
      )}
    </dialog>
  )
}
