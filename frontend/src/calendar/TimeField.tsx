import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { CheckIcon, ChevronDownIcon } from '../ui/icons'
import { popupFrame } from '../ui/popupFrame'
import { Sheet } from '../ui/Sheet'
import { minutesOfTime, parseTime, timeOptions, type TimeOption } from './dates'

interface Props {
  /** 读屏念的名字（hideLabel 时只给读屏，看得见的字由外面写） */
  label: string
  hideLabel?: boolean
  /** 09:30 这样的钟点，永远不是空的 */
  value: string
  /** 列表里的选项；不给就是一天里每 15 分钟一个 */
  options?: TimeOption[]
  onChange: (time: string) => void
  /** 外面判定有错（比如结束早于开始）：框标红 */
  invalid?: boolean
  /** 外面写的错误提示的 id */
  describedBy?: string
  /** 打的字看不懂时告诉外面（外面自己写提示）；不给就在框下面自己写 */
  onBadText?: (bad: boolean) => void
}

const GAP = 6
/** 和 .combo-list 的 max-height 一样 */
const MAX_HEIGHT = 240
const DAY_MINUTES = 24 * 60
/** 正好是 09:30 这样写全了的钟点：打完马上生效，不用等回车 */
const EXACT = /^([01]\d|2[0-3]):[0-5]\d$/

/** 现在的值不在格子上（比如 09:10）：按钟点插进列表，免得列表里找不到它 */
function withCurrent(options: TimeOption[], value: string) {
  const at = minutesOfTime(value)
  if (at < 0 || options.some((o) => o.time === value)) return options
  const list = [...options]
  const index = list.findIndex((o) => minutesOfTime(o.time) > at)
  list.splice(index < 0 ? list.length : index, 0, { time: value, label: value })
  return list
}

/** 离这个钟点最近的那一项（一天绕一圈算：23:55 离 00:00 近）；不是钟点返回 -1 */
function nearest(options: TimeOption[], time: string | null) {
  const target = time ? minutesOfTime(time) : -1
  if (target < 0) return -1
  let best = -1
  let bestGap = Infinity
  options.forEach((o, i) => {
    const d = Math.abs(minutesOfTime(o.time) - target)
    const gap = Math.min(d, DAY_MINUTES - d)
    if (gap < bestGap) {
      best = i
      bestGap = gap
    }
  })
  return best
}

/** 把列表里的一项滚出来：center 放到中间（刚打开时），不然只滚到刚好露出来。只滚列表自己，不带着弹窗滚 */
function reveal(list: HTMLElement | null, item: HTMLElement | null, center: boolean) {
  if (!list || !item) return
  const top = item.offsetTop
  const bottom = top + item.offsetHeight
  if (center) list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2
  else if (top < list.scrollTop) list.scrollTop = top
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
}

/**
 * 选钟点（一律 24 小时制，每 15 分钟一个）。
 * 电脑上是能打字的输入框（combobox），点一下或按下箭头弹出列表：不按输入筛选，只把最接近的那项标出来、滚到眼前。
 * 打字认 9、930、9:30、3pm、下午3点半 这些写法；写全了的 09:30 马上生效，别的回车或离开时才算，看不懂就退回原来的并提示。
 * 手机上输入框只读，点一下从底部升起一张钟点列表，点一项就选上、收起
 */
export function TimeField(props: Props) {
  const mobile = useMobileShell()
  return mobile ? <SheetTimeField {...props} /> : <ComboTimeField {...props} />
}

function ComboTimeField({ label, hideLabel, value, options, onChange, invalid, describedBy, onBadText }: Props) {
  const { t } = useTranslation()
  const inputId = useId()
  const listId = `${inputId}-list`
  const list = useMemo(() => withCurrent(options ?? timeOptions(), value), [options, value])
  // 正在打、还没生效的字；null 表示框里显示的就是 value
  const [draft, setDraft] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [bad, setBad] = useState(false)
  const [style, setStyle] = useState<CSSProperties>({})
  const input = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  // 刚打开：指着的那项放到列表中间；之后用键盘移动只滚到刚好露出来
  const centerNext = useRef(false)
  const badId = `${inputId}-bad`
  const ownMessage = bad && !onBadText

  const markBad = (next: boolean) => {
    if (next === bad) return
    setBad(next)
    onBadText?.(next)
  }

  const indexOf = (time: string | null) => {
    const exact = list.findIndex((o) => o.time === time)
    return exact >= 0 ? exact : nearest(list, time)
  }

  const openList = (at: number) => {
    centerNext.current = true
    setActive(at)
    setOpen(true)
  }

  const choose = (time: string) => {
    onChange(time)
    setDraft(null)
    markBad(false)
    setOpen(false)
  }

  /** 回车或离开：读打的字，看懂了就用，看不懂退回原来的并提示 */
  const commit = () => {
    if (draft === null) return
    const parsed = parseTime(draft)
    setDraft(null)
    if (parsed) {
      onChange(parsed)
      markBad(false)
    } else {
      markBad(true)
    }
  }

  const place = () => {
    const field = input.current
    const rect = field?.getBoundingClientRect()
    if (!field || !rect) return
    // 在弹窗里：弹窗有毛玻璃（backdrop-filter），fixed 的列表就按弹窗定位、超出弹窗的部分被切掉。
    // 所以位置从弹窗的左上角算，能放的地方也只到弹窗的边（不然列表跑到弹窗外面看不见，点了像没反应）
    const frame = popupFrame(field)
    const full = Math.min(listRef.current?.scrollHeight ?? 0, MAX_HEIGHT)
    const width = Math.max(listRef.current?.offsetWidth ?? 0, rect.width)
    const below = frame.bottom - rect.bottom - GAP - 8
    const above = rect.top - frame.top - GAP - 8
    // 下面放得下就往下；放不下往空间大的那边，再按能放的高度缩短（列表自己滑）
    const up = below < full && above > below
    const height = Math.max(Math.min(full, up ? above : below), 0)
    // 列表比输入框宽（结束时间后面写着多长）：右边放不下就往左挪
    const left = Math.max(frame.left + 8, Math.min(rect.left, frame.right - width - 8))
    setStyle({
      left: left - frame.origin.x,
      top: (up ? rect.top - GAP - height : rect.bottom + GAP) - frame.origin.y,
      minWidth: rect.width,
      maxHeight: height || undefined,
    })
  }

  useLayoutEffect(() => {
    if (open) place()
  }, [open])

  useLayoutEffect(() => {
    if (!open || active < 0) return
    reveal(listRef.current, document.getElementById(`${listId}-${active}`), centerNext.current)
    centerNext.current = false
  }, [open, active, listId])

  useEffect(() => {
    if (!open) return
    // 页面滚动或窗口大小变了：列表跟着输入框挪；输入框滚出屏幕就关掉（和 PickField 一样）
    const onMove = (e: Event) => {
      if (e.target instanceof Node && listRef.current?.contains(e.target)) return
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
  }, [open])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const down = e.key === 'ArrowDown'
      if (!open) {
        openList(indexOf(draft === null ? value : parseTime(draft)))
      } else {
        // 用箭头挑了：打了一半的字不要了，回车选指着的那项
        setDraft(null)
        setActive((i) => (i < 0 ? (down ? 0 : list.length - 1) : (i + (down ? 1 : -1) + list.length) % list.length))
      }
    } else if (e.key === 'Enter') {
      if (draft !== null) {
        e.preventDefault()
        commit()
        setOpen(false)
      } else if (open) {
        e.preventDefault()
        if (active >= 0) choose(list[active].time)
        else setOpen(false)
      }
    } else if (e.key === 'Escape' && (open || draft !== null)) {
      // 先收列表、丢掉打了一半的字，不让外面的弹窗跟着关
      e.preventDefault()
      e.stopPropagation()
      setDraft(null)
      setOpen(false)
    }
  }

  return (
    <div className="field time-field">
      <label className={hideLabel ? 'visually-hidden' : 'field-label'} htmlFor={inputId}>
        {label}
      </label>
      <div className="field-control">
        <input
          id={inputId}
          ref={input}
          className="input time-input"
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="none"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={invalid || bad ? true : undefined}
          aria-describedby={ownMessage ? badId : describedBy}
          autoComplete="off"
          spellCheck={false}
          value={draft ?? value}
          onChange={(e) => {
            const text = e.target.value
            if (EXACT.test(text)) {
              onChange(text)
              setDraft(null)
              markBad(false)
              setActive(indexOf(text))
              return
            }
            setDraft(text)
            const at = nearest(list, parseTime(text))
            if (!open) openList(at)
            else if (at >= 0) {
              centerNext.current = true
              setActive(at)
            }
          }}
          onClick={() => {
            if (!open) openList(indexOf(draft === null ? value : parseTime(draft)))
          }}
          onBlur={() => {
            commit()
            setOpen(false)
          }}
          onKeyDown={onKeyDown}
        />
        <ChevronDownIcon width={15} height={15} className="combo-chevron" aria-hidden="true" />
        {open && (
          <ul
            ref={listRef}
            id={listId}
            className="select-menu-list combo-list time-list"
            role="listbox"
            aria-label={t('calendar.pickTime', { label })}
            style={style}
          >
            {list.map((o, i) => (
              <li
                key={o.time}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={o.time === value}
                className={i === active ? 'is-active' : undefined}
                // 不让输入框丢掉焦点（丢了焦点列表就关了，点击就落空）
                onMouseDown={(e) => e.preventDefault()}
                onPointerEnter={() => setActive(i)}
                onClick={() => choose(o.time)}
              >
                <span className="select-menu-label">{o.label}</span>
                {o.time === value && <CheckIcon width={16} height={16} className="select-menu-check" />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {ownMessage && (
        <p className="field-error" id={badId}>
          {t('calendar.errors.bad_time')}
        </p>
      )}
    </div>
  )
}

function SheetTimeField({ label, hideLabel, value, options, onChange, invalid, describedBy }: Props) {
  const { t } = useTranslation()
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)
  const list = useMemo(() => withCurrent(options ?? timeOptions(), value), [options, value])

  // 打开时把现在选着的那项滚到中间
  useEffect(() => {
    if (!open) return
    reveal(listRef.current, listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? null, true)
  }, [open])

  return (
    <div className="field time-field">
      <label className={hideLabel ? 'visually-hidden' : 'field-label'} htmlFor={inputId}>
        {label}
      </label>
      <div className="field-control">
        {/* 只读：点了不弹键盘，弹钟点列表 */}
        <input
          id={inputId}
          className="input time-input"
          readOnly
          inputMode="none"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={describedBy}
          value={value}
          onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
              e.preventDefault()
              setOpen(true)
            }
          }}
        />
        <ChevronDownIcon width={15} height={15} className="combo-chevron" aria-hidden="true" />
      </div>
      <Sheet open={open} onClose={() => setOpen(false)} side="bottom" label={t('calendar.pickTime', { label })}>
        <p className="sheet-title">{label}</p>
        <ul ref={listRef} className="cal-time-sheet">
          {list.map((o) => (
            <li key={o.time}>
              <button
                type="button"
                className="cal-time-row"
                aria-pressed={o.time === value}
                onClick={() => {
                  onChange(o.time)
                  setOpen(false)
                }}
              >
                {o.label}
                {o.time === value && <CheckIcon width={18} height={18} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  )
}
