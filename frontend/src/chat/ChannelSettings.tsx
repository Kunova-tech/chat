import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { updateChannel, upsertConversation, type ChannelChange } from '../api/conversations'
import type { Conversation } from '../api/types'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { Switch } from '../ui/Switch'

/** 频道名、说明最长多少字，和服务器一样 */
const MAX_NAME = 64
const MAX_TOPIC = 200

/**
 * 管理频道页的「设置」：名字、说明、公告模式、谁能开话题。能管频道的人能改（ChannelSettingsEdit），别人只能看（ChannelSettingsView）
 */
export function ChannelSettingsEdit({ conversation: c }: { conversation: Conversation }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  // 打开时（和上次存好时）的名字和说明：和它比有没有改。别的负责人在我打开期间改了名字，我只改说明时不会把旧名字发回去盖掉
  const [initial, setInitial] = useState(() => ({ name: c.name ?? '', topic: c.topic ?? '' }))
  const [name, setName] = useState(initial.name)
  const [topic, setTopic] = useState(initial.topic)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [policyBusy, setPolicyBusy] = useState(false)
  const [policyError, setPolicyError] = useState<unknown>(null)

  // 只发改了的字段：老频道名超过 64 字时，只改说明不会被名字挡住
  const trimmedName = name.trim()
  const trimmedTopic = topic.trim()
  const nameChanged = trimmedName !== initial.name
  const topicChanged = trimmedTopic !== initial.topic
  const nameProblem = !nameChanged ? undefined : !trimmedName ? 'empty' : trimmedName.length > MAX_NAME ? 'long' : undefined
  const topicTooLong = topicChanged && trimmedTopic.length > MAX_TOPIC
  const canSave = (nameChanged || topicChanged) && !nameProblem && !topicTooLong

  const nameTaken = error instanceof ApiError && error.code === 'channel_name_taken'
  const nameError = nameTaken
    ? t('chat.channelNameTakenInTeam')
    : nameProblem === 'long'
      ? t('chat.channelNameMax')
      : nameProblem === 'empty'
        ? t('errors.field.required')
        : fieldError(error, 'name', t)
  const topicError = topicTooLong ? t('chat.channelDescriptionMax') : fieldError(error, 'topic', t)
  // 名字、说明下面已经写了原因的，不再在底下重复一遍
  const shownInField = nameTaken || (error instanceof ApiError && (error.fields.name || error.fields.topic))

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!canSave || saving) return
    const change: ChannelChange = {}
    if (nameChanged) change.name = trimmedName
    if (topicChanged) change.topic = trimmedTopic || null
    setError(null)
    setSaving(true)
    try {
      const saved = await updateChannel(c.id, change)
      upsertConversation(client, saved)
      // 存好留在这一页：以存好的为准，「保存」变灰
      setInitial({ name: saved.name ?? '', topic: saved.topic ?? '' })
      setName(saved.name ?? '')
      setTopic(saved.topic ?? '')
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  // 公告模式、谁能开话题和别的开关一样，拨了马上生效，不用点保存
  const togglePolicy = (on: boolean) => changeSwitch({ postPolicy: on ? 'leaders' : 'everyone' })
  const toggleTopics = (on: boolean) => changeSwitch({ topicPolicy: on ? 'managers' : 'everyone' })
  const changeSwitch = async (change: ChannelChange) => {
    setPolicyError(null)
    setPolicyBusy(true)
    try {
      upsertConversation(client, await updateChannel(c.id, change))
    } catch (err) {
      setPolicyError(err)
    } finally {
      setPolicyBusy(false)
    }
  }

  return (
    <>
      <form className="channel-info" onSubmit={(e) => void save(e)} noValidate>
        <TextField
          label={t('chat.channelName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={nameError}
        />
        <TextField
          label={t('chat.channelDescription')}
          hint={t('chat.channelDescriptionHint')}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          error={topicError}
        />
        {error && !shownInField ? <ErrorNotice error={error} /> : null}
        <div className="channel-info-save">
          <Button type="submit" busy={saving} disabled={!canSave}>
            {t('chat.save')}
          </Button>
        </div>
      </form>
      <div className="channel-info-policy">
        <Switch
          checked={c.postPolicy === 'leaders'}
          disabled={policyBusy}
          onChange={(on) => void togglePolicy(on)}
          label={t('chat.leadersOnly')}
          hint={t('chat.leadersOnlyHint')}
        />
        <Switch
          checked={c.topicPolicy === 'managers'}
          disabled={policyBusy}
          onChange={(on) => void toggleTopics(on)}
          label={t('topics.managersOnly')}
          hint={t('topics.managersOnlyHint')}
        />
        <ErrorNotice error={policyError} />
      </div>
    </>
  )
}

/** 只能看的「设置」。compact（电脑）：名字和说明已经在上面的横幅里，这里只列两条规矩，右边写「已开启 / 已关闭」，不画拨不动的开关 */
export function ChannelSettingsView({ conversation: c, compact }: { conversation: Conversation; compact: boolean }) {
  const { t } = useTranslation()
  const rules = [
    { key: 'post', on: c.postPolicy === 'leaders', label: t('chat.leadersOnly'), hint: t('chat.leadersOnlyHint') },
    { key: 'topics', on: c.topicPolicy === 'managers', label: t('topics.managersOnly'), hint: t('topics.managersOnlyHint') },
  ]
  if (compact) {
    return (
      <>
        <ul className="channel-rules">
          {rules.map((r) => (
            <li key={r.key}>
              <div className="channel-rule-head">
                <span className="switch-label">{r.label}</span>
                <span className={r.on ? 'channel-rule-state is-on' : 'channel-rule-state'}>
                  {t(r.on ? 'chat.ruleOn' : 'chat.ruleOff')}
                </span>
              </div>
              <p className="field-hint">{r.hint}</p>
            </li>
          ))}
        </ul>
        <p className="field-hint channel-rules-note">{t('chat.channelReadOnly')}</p>
      </>
    )
  }
  return (
    <>
      <dl className="channel-info-view">
        <dt>{t('chat.channelName')}</dt>
        <dd className="name-wrap">{c.name}</dd>
        <dt>{t('chat.channelDescription')}</dt>
        <dd className={c.topic ? 'name-wrap' : 'channel-info-empty'}>{c.topic || t('chat.noDescription')}</dd>
      </dl>
      <div className="channel-info-policy">
        {rules.map((r) => (
          <Switch key={r.key} checked={r.on} disabled onChange={() => undefined} label={r.label} hint={r.hint} />
        ))}
      </div>
      <p className="field-hint">{t('chat.channelReadOnly')}</p>
    </>
  )
}
