import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdateMe } from '../api/account'
import type { Me } from '../api/types'
import { fieldError } from '../lib/errors'
import { TextField } from '../ui/Field'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PHONE_MAX, validPhone } from './details'

/**
 * 个人资料里自己填电话：同事的资料卡上看得到。清空就是不给。
 * 没有保存按钮（2026-12）：离开输入框或按回车就自动保存，格式不对的不存
 */
export function PhoneSetting({ me }: { me: Me }) {
  const { t } = useTranslation()
  const save = useUpdateMe()
  const saved = me.phone ?? ''
  const [text, setText] = useState(saved)
  const trimmed = text.trim()
  const invalid = !validPhone(trimmed)
  const unchanged = trimmed === saved

  const commit = () => {
    if (invalid || unchanged || save.isPending) return
    save.mutate({ phone: trimmed }, { onSuccess: (next) => setText(next.phone ?? '') })
  }

  return (
    <form
      className="profile-phone"
      onSubmit={(e) => {
        e.preventDefault()
        commit()
      }}
    >
      <TextField
        label={t('profile.phone')}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={text}
        maxLength={PHONE_MAX}
        hint={t('profile.phoneHint')}
        error={invalid ? t('profile.phoneInvalid') : fieldError(save.error, 'phone', t)}
        onChange={(e) => {
          save.reset()
          setText(e.target.value)
        }}
        onBlur={commit}
      />
      <SaveStatus pending={save.isPending} done={save.isSuccess && unchanged} />
      {save.error && !fieldError(save.error, 'phone', t) ? <ErrorNotice error={save.error} /> : null}
    </form>
  )
}

/** 自动保存的小字：「正在保存…」「已保存」。没在存、也没刚存完时是空的（读屏会念出变化） */
export function SaveStatus({ pending, done }: { pending: boolean; done: boolean }) {
  const { t } = useTranslation()
  return (
    <span role="status" className="muted save-status">
      {pending ? t('profile.saving') : done ? t('profile.phoneSaved') : ''}
    </span>
  )
}
