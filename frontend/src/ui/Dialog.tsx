import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react'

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
  /** 弹窗本身的样式（日历的详情贴着点的那个事件时，用它定位） */
  style?: CSSProperties
  /** 有事正在做、onClose 可能先不关：Esc 不让浏览器自己关掉，只叫 onClose */
  holdOpen?: boolean
  /** 点弹窗外面不关：里面有东西会丢、又认不出来时用（图片编辑器、拍照）。有输入框的不用写，会自己认出来 */
  keepOpen?: boolean
  /** 放在标题上面的一排按钮（日历详情的编辑、取消、关闭） */
  toolbar?: ReactNode
}

/**
 * 里面有这些就是「正在填」：输入框、勾选、裁图的滑杆、已经选了的人。
 * 只是搜索框、分页用的单选、藏着的选文件框不算，点外面关掉不会丢东西
 */
const EDITING = 'textarea, input:not([type="search"], [type="radio"], [type="file"]), .pick-row[aria-pressed="true"]'

/**
 * 用原生 <dialog>：自带焦点限制和 Esc 关闭，关闭后焦点回到打开它的按钮。
 * 点弹窗外面：只是看的关掉；正在填的不关（误点一下，填的就没了），要点「取消」「关闭」或按 Esc，
 * 所以有输入框的弹窗一定要放一个「取消」或「关闭」，手机上没有 Esc
 */
export function Dialog({ open, title, onClose, children, actions, wide, className, initialFocus, style, holdOpen, keepOpen, toolbar }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  // 从里面按下、拖到外面才松开（选文字时常这样），浏览器也算点了外面：记下是不是从里面按下的
  const pressedInside = useRef(false)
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
      style={style}
      tabIndex={initialFocus === 'dialog' ? -1 : undefined}
      // React 里 close 事件会从里面的弹窗冒到外面的弹窗：只认自己的，不然关掉里面那个，外面的也跟着关了
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onCancel={(e) => {
        if (!holdOpen || e.target !== e.currentTarget) return
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        pressedInside.current = e.target !== ref.current
      }}
      onClick={(e) => {
        const dragged = pressedInside.current
        pressedInside.current = false
        if (e.target !== ref.current || dragged || keepOpen || ref.current.querySelector(EDITING)) return
        onClose()
      }}
    >
      {open && (
        <div className="dialog-body">
          {toolbar && <div className="dialog-toolbar">{toolbar}</div>}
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
