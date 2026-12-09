import { useTranslation } from 'react-i18next'
import { setAppearance, useAppearance, type FontSize } from '../lib/appearance'
import { Switch } from '../ui/Switch'

/** 设置 →「外观」：字号、紧凑列表、毛玻璃、减少动画。只影响这台设备 */
export function AppearanceSettings() {
  const { t } = useTranslation()
  const look = useAppearance()
  return (
    <div className="settings-section">
      <p className="settings-group-title">{t('appearance.text')}</p>
      <div className="settings-card">
        <div className="settings-row">
          <span className="settings-row-label settings-row-text" id="font-size-label">
            {t('appearance.fontSize')}
          </span>
          <div className="segmented settings-segmented" role="radiogroup" aria-labelledby="font-size-label">
            {(['small', 'normal', 'large'] as FontSize[]).map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="font-size"
                  checked={look.font === value}
                  onChange={() => setAppearance({ font: value })}
                />
                {t(`appearance.fonts.${value}`)}
              </label>
            ))}
          </div>
        </div>
        <Switch
          checked={look.compact}
          onChange={(compact) => setAppearance({ compact })}
          label={t('appearance.compact')}
          hint={t('appearance.compactHint')}
        />
      </div>
      <p className="settings-group-title">{t('appearance.effects')}</p>
      <div className="settings-card">
        <Switch
          checked={look.glass}
          onChange={(glass) => setAppearance({ glass })}
          label={t('appearance.glass')}
          hint={t('appearance.glassHint')}
        />
        <Switch
          checked={look.reduceMotion}
          onChange={(reduceMotion) => setAppearance({ reduceMotion })}
          label={t('appearance.reduceMotion')}
          hint={t('appearance.reduceMotionHint')}
        />
      </div>
      <p className="settings-foot">{t('appearance.deviceOnly')}</p>
    </div>
  )
}
