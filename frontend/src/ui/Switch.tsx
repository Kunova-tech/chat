import { useId, type ReactNode } from 'react'

/** 开关：一行文字 + 右边的拨动开关，点整行都能切换。马上生效，不用保存 */
export function Switch({ checked, onChange, label, hint, disabled, icon }: {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  label: string
  hint?: string
  /** 设置卡片里一行左边的小图标 */
  icon?: ReactNode
}) {
  const id = useId()
  return (
    <label className="switch-row">
      {icon && <span className="settings-row-icon">{icon}</span>}
      <span className="switch-text">
        <span className="switch-label">{label}</span>
        {hint && (
          <span className="field-hint" id={`${id}-hint`}>
            {hint}
          </span>
        )}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )
}
