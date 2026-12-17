// 安卓 App 里「个人资料」的一项：打开 App 时要指纹、人脸或锁屏密码。设置存在这台手机上，浏览器里不显示
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ErrorNotice } from '../ui/ErrorNotice'
import { LockIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'
import { LOCK_AFTER_CHOICES, native, type LockAfter, type LockSettings } from './bridge'

export function AppLockSetting() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<(LockSettings & { available: boolean }) | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let live = true
    native
      ?.getLockSettings?.()
      .then((s) => live && setSettings(s))
      .catch((e: unknown) => live && setError(e))
    return () => {
      live = false
    }
  }, [])

  if (!native?.setLockSettings || !settings) return null
  const setLock = native.setLockSettings

  // 打开时外壳先弹验证框；没通过的话返回原来的设置
  const save = async (next: LockSettings) => {
    setError(null)
    try {
      const saved = await setLock(next)
      setSettings((s) => s && { ...s, enabled: saved.enabled, afterSeconds: saved.afterSeconds as LockAfter })
    } catch (e) {
      setError(e)
    }
  }

  return (
    // 和上面「账号」「电话和工作时间」一样：小标题加一张卡片
    <section aria-labelledby="app-lock-title">
      <h2 className="settings-group-title" id="app-lock-title">
        {t('appLock.title')}
      </h2>
      <div className="settings-card">
      <Switch
        icon={<LockIcon />}
        checked={settings.enabled}
        disabled={!settings.available}
        onChange={(enabled) => void save({ enabled, afterSeconds: settings.afterSeconds })}
        label={t('appLock.require')}
        hint={settings.available ? t('appLock.hint') : t('appLock.unavailable')}
      />
      {settings.enabled && (
        <fieldset className="app-lock-after">
          <legend className="field-label">{t('appLock.after')}</legend>
          <div className="segmented">
            {LOCK_AFTER_CHOICES.map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="app-lock-after"
                  checked={settings.afterSeconds === value}
                  onChange={() => void save({ enabled: true, afterSeconds: value })}
                />
                {t(`appLock.choices.${value}`)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      </div>
      <ErrorNotice error={error} />
    </section>
  )
}
