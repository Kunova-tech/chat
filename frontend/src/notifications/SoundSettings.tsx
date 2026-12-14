import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { put } from '../api/client'
import type { CallSound, MessageSound, NotificationSettings } from '../api/types'
import { desktop } from '../desktop/bridge'
import { isNativeApp, native } from '../native/bridge'
import { useNativeInfo } from '../native/nativeInfo'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { BellIcon, PhoneIcon, PlayIcon, SettingsIcon, SquareIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'
import { Switch } from '../ui/Switch'
import {
  CALL_SOUNDS,
  DEFAULT_CALL_SOUND,
  DEFAULT_MESSAGE_SOUND,
  MESSAGE_SOUNDS,
  playPreview,
  settingsKey,
  stopPreview,
  useNotificationSettings,
} from './sounds'

type Kind = 'message' | 'call'
type Patch = Partial<Pick<NotificationSettings, 'messageSound' | 'callSound'>>

/**
 * 「设置 → 通知」中间「声音」：消息提示音、来电铃声，跟着账号走。
 * 电脑上是下拉选声音加试听；安卓 App 里声音由系统的通知渠道决定，只能开关，换铃声去系统设置
 */
export function SoundSettings() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const settings = useNotificationSettings()
  const [error, setError] = useState<unknown>(null)
  const [playing, setPlaying] = useState<Kind | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  // 离开页面时停掉试听
  useEffect(() => stopPreview, [])

  const data = settings.data
  if (!data) return <ErrorNotice error={settings.error} />
  const messageSound = data.messageSound ?? DEFAULT_MESSAGE_SOUND
  const callSound = data.callSound ?? DEFAULT_CALL_SOUND

  // 马上保存；只发声音两项会被服务器当成「免打扰没带」，所以连同现在的免打扰一起发（免打扰那边保存时不带声音）
  const save = (patch: Patch) => {
    setError(null)
    const before = client.getQueryData<NotificationSettings>(settingsKey) ?? data
    client.setQueryData(settingsKey, { ...before, ...patch })
    queue.current = queue.current
      .catch(() => undefined)
      .then(() => {
        const now = client.getQueryData<NotificationSettings>(settingsKey) ?? before
        return put<NotificationSettings>('/api/notifications/settings', { ...now, ...patch })
      })
      .then(
        (saved) => client.setQueryData(settingsKey, saved),
        (e: unknown) => {
          setError(e)
          void client.invalidateQueries({ queryKey: settingsKey })
        },
      )
  }

  const preview = (kind: Kind, name: string) => {
    if (playing === kind) {
      stopPreview()
      return
    }
    setPlaying(kind)
    playPreview(kind, name, () => setPlaying((p) => (p === kind ? null : p)))
  }

  return (
    <section className="profile-section settings-section" id="sounds" aria-labelledby="sounds-title">
      <h2 className="settings-group-title" id="sounds-title">
        {t('sounds.title')}
      </h2>
      {isNativeApp ? (
        <NativeSounds messageSound={messageSound} callSound={callSound} save={save} />
      ) : (
        <div className="settings-card">
          <SoundRow
            kind="message"
            icon={<BellIcon />}
            value={messageSound}
            options={MESSAGE_SOUNDS}
            playing={playing === 'message'}
            onPreview={(name) => preview('message', name)}
            onChange={(v) => save({ messageSound: v as MessageSound })}
          />
          <SoundRow
            kind="call"
            icon={<PhoneIcon />}
            value={callSound}
            options={CALL_SOUNDS}
            playing={playing === 'call'}
            onPreview={(name) => preview('call', name)}
            onChange={(v) => save({ callSound: v as CallSound })}
          />
        </div>
      )}
      <p className="settings-foot">
        {t('sounds.quietNote')}
        {desktop && !desktop.pageSounds ? ` ${t('sounds.updateDesktop')}` : ''}
      </p>
      <ErrorNotice error={error} />
    </section>
  )
}

function SoundRow({ kind, icon, value, options, playing, onPreview, onChange }: {
  kind: Kind
  icon: React.ReactNode
  value: string
  options: string[]
  playing: boolean
  onPreview: (name: string) => void
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const label = t(kind === 'message' ? 'sounds.message' : 'sounds.call')
  return (
    <div className="settings-row sound-row">
      <span className="settings-row-icon">{icon}</span>
      <span className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        <span className="field-hint">{t(kind === 'message' ? 'sounds.messageHint' : 'sounds.callHint')}</span>
      </span>
      <SelectMenu
        value={value}
        label={label}
        options={options.map((o) => ({ value: o, label: t(`sounds.names.${o}`) }))}
        onChange={onChange}
      />
      <button
        type="button"
        className="icon-button sound-preview"
        disabled={value === 'off'}
        aria-pressed={playing}
        aria-label={t(playing ? 'sounds.stop' : 'sounds.preview', { name: label })}
        title={t(playing ? 'sounds.stop' : 'sounds.preview', { name: label })}
        onClick={() => onPreview(value)}
      >
        {playing ? <SquareIcon /> : <PlayIcon />}
      </button>
    </div>
  )
}

/** 安卓 App：声音由系统的通知渠道决定，这里只能开关；换铃声、调震动去系统设置（0.7.0 起的外壳） */
function NativeSounds({ messageSound, callSound, save }: { messageSound: MessageSound; callSound: CallSound; save: (p: Patch) => void }) {
  const { t } = useTranslation()
  const info = useNativeInfo()
  const capable = info?.quietSounds === true
  return (
    <div className="settings-card">
      <Switch
        icon={<BellIcon />}
        checked={messageSound !== 'off'}
        onChange={(on) => save({ messageSound: on ? DEFAULT_MESSAGE_SOUND : 'off' })}
        label={t('sounds.message')}
        hint={capable ? t('sounds.messageHint') : t('sounds.updateApp')}
      />
      <Switch
        icon={<PhoneIcon />}
        checked={callSound !== 'off'}
        onChange={(on) => save({ callSound: on ? DEFAULT_CALL_SOUND : 'off' })}
        label={t('sounds.call')}
        hint={capable ? t('sounds.callHint') : t('sounds.updateApp')}
      />
      {capable && native?.openNotificationSettings && (
        <div className="settings-row">
          <span className="settings-row-icon">
            <SettingsIcon />
          </span>
          <span className="settings-row-text">
            <span className="settings-row-label">{t('sounds.system')}</span>
            <span className="field-hint">{t('sounds.systemHint')}</span>
          </span>
          <Button variant="quiet" size="small" aria-label={t('sounds.system')} onClick={() => void native?.openNotificationSettings?.()}>
            {t('sounds.systemOpen')}
          </Button>
        </div>
      )}
    </div>
  )
}
