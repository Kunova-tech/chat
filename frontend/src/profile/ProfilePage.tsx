import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe, useUpdateMe } from '../api/account'
import { ApiError } from '../api/client'
import type { Theme } from '../api/types'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { errorMessage } from '../lib/errors'
import { applyTheme, useChosenTheme } from '../lib/theme'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { NotificationSettings } from '../notifications/NotificationSettings'

const MAX_NAME = 64

/** 个人资料：名字、语言、深浅色。保存在账号里，其他设备马上跟着变 */
export function ProfilePage() {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const name = useUpdateMe()
  const prefs = useUpdateMe()
  const theme = useChosenTheme()
  const [draft, setDraft] = useState(me.displayName)
  const [saved, setSaved] = useState(false)
  const trimmed = draft.trim()
  const lang: Lang = i18n.language === 'en' ? 'en' : 'zh'

  // 在别的设备上改了名字：没在编辑时跟着变
  const [lastSeen, setLastSeen] = useState(me.displayName)
  if (me.displayName !== lastSeen) {
    setLastSeen(me.displayName)
    if (draft === lastSeen) setDraft(me.displayName)
  }

  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), 2500)
    return () => clearTimeout(timer)
  }, [saved])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!trimmed || trimmed === me.displayName) return
    name.mutate({ displayName: trimmed }, { onSuccess: () => setSaved(true) })
  }

  const chooseLang = (next: Lang) => {
    void setLanguage(next)
    prefs.mutate({ locale: toLocale(next) })
  }

  const chooseTheme = (next: Theme) => {
    applyTheme(next)
    prefs.mutate({ theme: next })
  }

  const fieldError = name.error instanceof ApiError && name.error.fields.displayName ? errorMessage(name.error, t) : undefined

  return (
    <div className="page page-narrow profile">
      <h1 className="page-title">{t('profile.title')}</h1>
      <p className="page-lead">{t('profile.lead')}</p>

      <div className="profile-card">
        <Avatar name={trimmed || me.displayName} seed={me.id} size={64} />
        <div className="profile-card-text">
          <p className="profile-name">{trimmed || me.displayName}</p>
          <p className="profile-email">{me.email}</p>
        </div>
      </div>

      <form className="profile-section" onSubmit={submit}>
        <TextField
          label={t('auth.displayName')}
          hint={t('profile.nameHint')}
          value={draft}
          maxLength={MAX_NAME}
          autoComplete="name"
          error={fieldError || (!trimmed ? t('errors.field.required') : undefined)}
          onChange={(e) => {
            setDraft(e.target.value)
            setSaved(false)
          }}
        />
        <div className="profile-actions">
          <Button type="submit" busy={name.isPending} disabled={!trimmed || trimmed === me.displayName}>
            {t('profile.saveName')}
          </Button>
          <span className="profile-saved" role="status">
            {saved ? t('profile.nameSaved') : ''}
          </span>
        </div>
        {!fieldError && name.error ? <ErrorNotice error={name.error} /> : null}
      </form>

      <fieldset className="profile-section">
        <legend className="field-label">{t('common.language')}</legend>
        <div className="segmented">
          {(['zh', 'en'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="language" checked={lang === value} onChange={() => chooseLang(value)} />
              {value === 'zh' ? '中文' : 'English'}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="profile-section">
        <legend className="field-label">{t('profile.theme')}</legend>
        <div className="segmented">
          {(['system', 'dark', 'light'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="theme" checked={theme === value} onChange={() => chooseTheme(value)} />
              {t(`profile.themes.${value}`)}
            </label>
          ))}
        </div>
        <p className="field-hint">{t('profile.syncHint')}</p>
        {prefs.error ? <ErrorNotice error={prefs.error} /> : null}
      </fieldset>

      <NotificationSettings />
    </div>
  )
}
