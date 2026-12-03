import type { ButtonHTMLAttributes } from 'react'

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'quiet' | 'danger' | 'text'
  size?: 'normal' | 'small'
  block?: boolean
  busy?: boolean
}

export function Button({ variant = 'primary', size = 'normal', block, busy, className, children, disabled, ...rest }: Props) {
  const classes = ['btn', `btn-${variant}`, size === 'small' && 'btn-small', block && 'btn-block', className]
    .filter(Boolean)
    .join(' ')
  return (
    <button className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  )
}
