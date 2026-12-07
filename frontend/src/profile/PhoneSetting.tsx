import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdateMe } from '../api/account'
import type { Me } from '../api/types'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Field'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PHONE_MAX, validPhone } from './details'

/** 个人资料里自己填电话：同事的资料卡上看得到。清空再保存就是不给 */
export function PhoneSetting({ me }: { me: Me }) {
  const { t } = useTranslation()
  const save = useUpdateMe()
  const saved = me.phone ?? ''
  const [text, setText] = useState(saved)
  const trimmed = text.trim()
  const invalid = !validPhone(trimmed)
  const unchanged = trimmed === saved

  return (
    <form
      className="profile-phone"
      onSubmit={(e) => {
        e.preventDefault()
        if (!invalid && !unchanged) save.mutate({ phone: trimmed }, { onSuccess: (next) => setText(next.phone ?? '') })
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
      />
      <div className="profile-phone-actions">
        <Button type="submit" size="small" busy={save.isPending} disabled={invalid || unchanged}>
          {t('profile.phoneSave')}
        </Button>
        <span role="status" className="muted">
          {save.isSuccess && unchanged ? t('profile.phoneSaved') : ''}
        </span>
      </div>
      {save.error && !fieldError(save.error, 'phone', t) ? <ErrorNotice error={save.error} /> : null}
    </form>
  )
}
