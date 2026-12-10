import { useId, useState, type InputHTMLAttributes, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { EyeIcon, EyeOffIcon, LockIcon } from './icons'

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  hint?: ReactNode
  error?: string
  /** 框里左边的小图标（登录页的信封、锁，2026-12 改版草图） */
  icon?: ReactNode
  /** 拿到里面的输入框（比如选了人以后把光标放回去） */
  ref?: Ref<HTMLInputElement>
}

export function TextField({ label, hint, error, id, icon, ...rest }: Props) {
  const fallbackId = useId()
  const inputId = id ?? fallbackId
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined
  return (
    <div className="field">
      <label className="field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="field-control">
        {icon && <span className="field-icon">{icon}</span>}
        <input
          id={inputId}
          className={`input${icon ? ' input-with-icon' : ''}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      </div>
      {error ? (
        <p className="field-error" id={`${inputId}-error`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="field-hint" id={`${inputId}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  )
}

/** 密码框：左边一把锁，右边「显示密码」 */
export function PasswordField({ label, hint, error, id, icon = <LockIcon />, ...rest }: Props) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  const fallbackId = useId()
  const inputId = id ?? fallbackId
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined
  return (
    <div className="field">
      <label className="field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="field-control">
        <span className="field-icon">{icon}</span>
        <input
          id={inputId}
          className="input input-with-action input-with-icon"
          type={visible ? 'text' : 'password'}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
        <button
          type="button"
          className="input-action"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t('auth.hidePassword') : t('auth.showPassword')}
          aria-pressed={visible}
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
      {error ? (
        <p className="field-error" id={`${inputId}-error`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="field-hint" id={`${inputId}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  )
}
