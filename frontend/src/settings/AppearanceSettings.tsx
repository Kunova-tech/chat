import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdateMe } from '../api/account'
import type { Theme } from '../api/types'
import { useShotSource } from '../chat/useShotSuggestions'
import { setLanguage, toLocale, type Lang } from '../i18n'
import { FONT_DEFAULT, FONT_MAX, FONT_MIN, setAppearance, useAppearance } from '../lib/appearance'
import { setAskShot, useAskShot } from '../lib/askShot'
import { applyTheme, useChosenTheme } from '../lib/theme'
import { applyWallpaper, useWallpaper, WALLPAPERS, wallpaperClass, type Wallpaper } from '../lib/wallpaper'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from '../ui/icons'
import { Switch } from '../ui/Switch'

const THEMES: { value: Theme; icon: typeof MoonIcon }[] = [
  { value: 'dark', icon: MoonIcon },
  { value: 'light', icon: SunIcon },
  { value: 'system', icon: MonitorIcon },
]

/**
 * 设置 →「外观」（2026-12 改版草图）：上面三张主题卡片（夜间 / 浅色 / 跟随系统，带小预览），
 * 「聊天背景」：六套图案加「不要图案」，小图就是真的那张；
 * 下面「显示」：语言、字号（拖动条，号码 13–21）、紧凑列表、毛玻璃、减少动画、截图后问要不要发（这台设备做得到才有）。
 * 主题、聊天背景和语言存在账号里（换设备也一样）；其他只影响这台设备
 */
export function AppearanceSettings() {
  const { t, i18n } = useTranslation()
  const look = useAppearance()
  const theme = useChosenTheme()
  const prefs = useUpdateMe()
  const wallpaper = useWallpaper()
  const askShot = useAskShot()
  const shotSource = useShotSource()
  const lang: Lang = i18n.language === 'en' ? 'en' : 'zh'

  const chooseTheme = (next: Theme) => {
    applyTheme(next)
    prefs.mutate({ theme: next })
  }
  const chooseWallpaper = (next: Wallpaper) => {
    applyWallpaper(next)
    prefs.mutate({ wallpaper: next })
  }
  const chooseLang = (next: Lang) => {
    void setLanguage(next)
    prefs.mutate({ locale: toLocale(next) })
  }

  return (
    <div className="settings-section">
      <p className="settings-group-title" id="theme-label">
        {t('appearance.theme')}
      </p>
      <div className="theme-cards" role="radiogroup" aria-labelledby="theme-label">
        {THEMES.map(({ value, icon: Icon }) => (
          <label key={value} className={`theme-card is-${value}${theme === value ? ' is-current' : ''}`}>
            <input type="radio" name="theme" className="visually-hidden" checked={theme === value} onChange={() => chooseTheme(value)} />
            <span className="theme-card-preview" aria-hidden="true">
              <span className="theme-card-side" />
              <span className="theme-card-main">
                <span className="theme-card-line" />
                <span className="theme-card-line is-short" />
                <span className="theme-card-bubble" />
              </span>
            </span>
            <span className="theme-card-name">
              <Icon width={16} height={16} />
              {t(`appearance.themeNames.${value}`)}
              {theme === value && (
                <span className="theme-card-check" aria-hidden="true">
                  <CheckIcon width={12} height={12} />
                </span>
              )}
            </span>
          </label>
        ))}
      </div>

      <p className="settings-group-title" id="wallpaper-label">
        {t('appearance.wallpaper')}
      </p>
      <div className="wall-cards" role="radiogroup" aria-labelledby="wallpaper-label">
        {WALLPAPERS.map((value) => (
          <label key={value} className={`theme-card${wallpaper === value ? ' is-current' : ''}`}>
            <input type="radio" name="wallpaper" className="visually-hidden" checked={wallpaper === value} onChange={() => chooseWallpaper(value)} />
            <span className={`wall-card-preview${wallpaperClass(value)}`} aria-hidden="true">
              <span className="wall-card-bubble" />
              <span className="wall-card-bubble is-mine" />
            </span>
            <span className="theme-card-name">
              {t(`appearance.wallpapers.${value}`)}
              {wallpaper === value && (
                <span className="theme-card-check" aria-hidden="true">
                  <CheckIcon width={12} height={12} />
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
      <p className="settings-foot wall-foot">{t('appearance.wallpaperHint')}</p>
      {/* 和「通知」页一样，说明写在那一组下面的小字里，标题下面不再单独一段 */}

      <p className="settings-group-title">{t('appearance.display')}</p>
      <div className="settings-card">
        <div className="settings-row">
          <span className="settings-row-label settings-row-text" id="language-label">
            {t('appearance.language')}
            <span className="settings-row-hint">{t('appearance.languageHint')}</span>
          </span>
          <div className="segmented settings-segmented" role="radiogroup" aria-labelledby="language-label">
            {(['zh', 'en'] as const).map((value) => (
              <label key={value}>
                <input type="radio" name="language" checked={lang === value} onChange={() => chooseLang(value)} />
                {value === 'zh' ? '中文' : 'English'}
              </label>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <span className="settings-row-label settings-row-text" id="font-size-label">
            {t('appearance.fontSize')}
            <span className="settings-row-hint">{t('appearance.fontHint')}</span>
          </span>
          <FontSlider value={look.font} />
        </div>
        <Switch
          checked={look.compact}
          onChange={(compact) => setAppearance({ compact })}
          label={t('appearance.compact')}
          hint={t('appearance.compactHint')}
        />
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
        {shotSource && (
          <Switch checked={askShot} onChange={setAskShot} label={t('appearance.askShot')}
            hint={t(shotSource === 'gallery' ? 'appearance.askShotHintPhotos' : 'appearance.askShotHint')} />
        )}
      </div>
      {/* 放在最后：说的是哪些跟着账号、哪些只在这台设备 */}
      <p className="settings-foot">{t('appearance.lead')}</p>
      <ErrorNotice error={prefs.error} />
    </div>
  )
}

/**
 * 字号拖动条：左小右大，滑块上面显示号码。拖的时候整个界面跟着变（就是预览），每动一档就存。
 * 每一档一个小点，标准（15）那档的点大一点，方便拖回去
 */
function FontSlider({ value }: { value: number }) {
  const { t } = useTranslation()
  const [dragging, setDragging] = useState(false)
  const steps = Array.from({ length: FONT_MAX - FONT_MIN + 1 }, (_, i) => FONT_MIN + i)
  const at = (value - FONT_MIN) / (FONT_MAX - FONT_MIN)
  const stop = () => setDragging(false)
  return (
    <div className={`font-slider${dragging ? ' is-dragging' : ''}`} style={{ '--at': at } as CSSProperties}>
      <span className="font-slider-a is-small" aria-hidden="true">
        A
      </span>
      <div className="font-slider-track">
        <span className="font-slider-bubble" aria-hidden="true">
          {value}
        </span>
        <span className="font-slider-ticks" aria-hidden="true">
          {steps.map((n) => (
            <span key={n} className={`${n <= value ? 'is-on' : ''}${n === FONT_DEFAULT ? ' is-default' : ''}`} />
          ))}
        </span>
        <input
          type="range"
          min={FONT_MIN}
          max={FONT_MAX}
          step={1}
          value={value}
          aria-labelledby="font-size-label"
          aria-valuetext={value === FONT_DEFAULT ? `${value}（${t('appearance.fontDefault')}）` : String(value)}
          onChange={(e) => setAppearance({ font: Number(e.target.value) })}
          onPointerDown={() => setDragging(true)}
          onPointerUp={stop}
          onPointerCancel={stop}
          onBlur={stop}
        />
      </div>
      <span className="font-slider-a is-big" aria-hidden="true">
        A
      </span>
    </div>
  )
}
