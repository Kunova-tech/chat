import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdateMe } from '../api/account'
import type { Me } from '../api/types'
import { fieldError } from '../lib/errors'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PHONE_MAX, validPhone } from './details'

/**
 * 个人资料「关于我」里的电话：那一行本身就是输入框（2026-12），点一下直接改，不用先点「改」再展开表单。
 * 离开输入框或按回车就自动保存，格式不对的不存；清空就是不给。同事的资料卡上看得到
 */
export function PhoneSetting({ me }: { me: Me }) {
  const { t } = useTranslation()
  const save = useUpdateMe()
  const saved = me.phone ?? ''
  const [text, setText] = useState(saved)
  const trimmed = text.trim()
  const invalid = !validPhone(trimmed)
  const unchanged = trimmed === saved
  const serverError = fieldError(save.error, 'phone', t)
  const error = invalid ? t('profile.phoneInvalid') : serverError

  const commit = () => {
    if (invalid || unchanged || save.isPending) return
    save.mutate({ phone: trimmed }, { onSuccess: (next) => setText(next.phone ?? '') })
  }

  return (
    <form
      className="profile-phone-inline"
      onSubmit={(e) => {
        e.preventDefault()
        commit()
        // 回车存完就离开输入框，像填好了一样
        ;(document.activeElement as HTMLElement | null)?.blur()
      }}
    >
      <input
        id="profile-phone-input"
        className="profile-inline-input"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={text}
        maxLength={PHONE_MAX}
        placeholder={t('profile.phoneEmpty')}
        aria-label={t('profile.phone')}
        aria-invalid={error ? true : undefined}
        aria-describedby="profile-phone-sub"
        onChange={(e) => {
          save.reset()
          setText(e.target.value)
        }}
        onBlur={commit}
      />
      <span id="profile-phone-sub" className={error ? 'profile-about-sub is-error' : 'profile-about-sub'}>
        {error || (
          <>
            {t('profile.phone')}
            <SaveStatus pending={save.isPending} done={save.isSuccess && unchanged} />
          </>
        )}
      </span>
      {save.error && !serverError ? <ErrorNotice error={save.error} /> : null}
    </form>
  )
}

/** 自动保存的小字：「正在保存…」「已保存」。没在存、也没刚存完时是空的（读屏会念出变化） */
export function SaveStatus({ pending, done }: { pending: boolean; done: boolean }) {
  const { t } = useTranslation()
  const text = pending ? t('profile.saving') : done ? t('profile.phoneSaved') : ''
  return (
    <span role="status" className="muted save-status">
      {text && ` · ${text}`}
    </span>
  )
}
