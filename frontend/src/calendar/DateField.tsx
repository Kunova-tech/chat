import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { dateFieldLabel, parseDateParam } from './dates'

interface Props {
  /** 读屏念的名字（hideLabel 时只给读屏，看得见的字由外面写） */
  label: string
  hideLabel?: boolean
  /** 2026-12-09 这样的日期 */
  value: string
  /** 最早能选哪天（结束日期不早于开始） */
  min?: string
  invalid?: boolean
  describedBy?: string
  onChange: (value: string) => void
}

/**
 * 选日期：框里写「12月9日 周三」（不是今年的带上年），上面盖着一个透明的原生日期框。
 * 手机上点了是系统自己的日历；电脑上点框里任何地方都弹出浏览器的日历（showPicker）。清空了不算，保留原来的日子
 */
export function DateField({ label, hideLabel, value, min, invalid, describedBy, onChange }: Props) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const mobile = useMobileShell()
  const day = parseDateParam(value)
  // 只用来看是不是今年（打开表单时的今年就够了）
  const [today] = useState(() => new Date())

  return (
    <div className="field cal-date-field">
      <label className={hideLabel ? 'visually-hidden' : 'field-label'} htmlFor={id}>
        {label}
      </label>
      <div className="field-control cal-date-control">
        <span className="input cal-date-text" aria-hidden="true">
          {day ? dateFieldLabel(day, today, t, i18n.language) : value}
        </span>
        <input
          id={id}
          type="date"
          className="cal-date-input"
          value={value}
          min={min}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            if (parseDateParam(e.target.value)) onChange(e.target.value)
          }}
          onClick={(e) => {
            if (mobile) return
            // 不是所有浏览器都有 showPicker，弹不出来也没关系（还能用键盘改）
            try {
              e.currentTarget.showPicker?.()
            } catch {
              // 忽略
            }
          }}
        />
      </div>
    </div>
  )
}
