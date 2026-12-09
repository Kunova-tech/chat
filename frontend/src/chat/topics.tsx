import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { conversationPath, updateChannel, upsertConversation, useCreateTopic, useDeleteChannel } from '../api/conversations'
import type { Conversation } from '../api/types'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { CloseIcon, HashIcon } from '../ui/icons'
import { Emoji } from './EmojiImg'
import { EmojiPanel } from './EmojiPanel'

/*
 * 频道下面的话题（像 Telegram 群里的话题）：频道里分出来的分支，每个话题自己一串消息、自己的未读。
 * 话题的成员就是频道的成员；开话题的人和能管频道的人能改名、换图标、关闭、删除。
 */

/** 话题的图标：选了表情就是表情，没选是 # */
export function TopicIcon({ topic, className }: { topic: Pick<Conversation, 'topicIcon'>; className?: string }) {
  return topic.topicIcon ? (
    <Emoji emoji={topic.topicIcon} className={`topic-emoji${className ? ` ${className}` : ''}`} />
  ) : (
    <HashIcon className={className} />
  )
}

/**
 * 新建话题（不带 topic）或改话题的名字和图标（带 topic）。图标是一个表情，点图标按钮在弹窗里打开表情面板选，可以去掉。
 * 新建好直接打开这个话题
 */
export function TopicDialog({ channel, topic, open, onClose }: {
  channel: Conversation
  topic?: Conversation
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const create = useCreateTopic(channel.id)
  const [name, setName] = useState(topic?.name ?? '')
  const [icon, setIcon] = useState<string | null>(topic?.topicIcon ?? null)
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<unknown>(null)
  // 打开时（或换了要改的话题）把名字和图标重新填好
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const key = open ? (topic?.id ?? 'new') : null
  if (key !== openedFor) {
    setOpenedFor(key)
    if (key) {
      setName(topic?.name ?? '')
      setIcon(topic?.topicIcon ?? null)
      setPicking(false)
      setSaveError(null)
      create.reset()
    }
  }

  const error = topic ? saveError : create.error
  const taken = (error as { code?: string } | null)?.code === 'topic_name_taken'

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = name.trim()
    if (!clean) return
    if (!topic) {
      create.mutate(
        { name: clean, icon },
        {
          onSuccess: (created) => {
            onClose()
            navigate(conversationPath(created))
          },
        },
      )
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      const change: { name?: string; icon?: string | null } = {}
      if (clean !== topic.name) change.name = clean
      if (icon !== (topic.topicIcon ?? null)) change.icon = icon
      if (Object.keys(change).length > 0) upsertConversation(client, await updateChannel(topic.id, change))
      onClose()
    } catch (err) {
      setSaveError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={topic ? t('topics.editTitle') : t('topics.newTitle', { channel: channel.name ?? '' })}
      onClose={onClose}
    >
      <form onSubmit={(e) => void submit(e)} noValidate>
        {!topic && <p className="dialog-text">{t('topics.newLead', { channel: channel.name ?? '' })}</p>}
        <div className="topic-name-row">
          <button
            type="button"
            className="topic-icon-pick"
            aria-label={t('topics.pickIcon')}
            title={t('topics.pickIcon')}
            aria-expanded={picking}
            onClick={() => setPicking((p) => !p)}
          >
            <TopicIcon topic={{ topicIcon: icon }} />
          </button>
          <TextField
            label={t('topics.name')}
            placeholder={t('topics.namePlaceholder')}
            value={name}
            maxLength={64}
            required
            autoFocus
            onChange={(e) => {
              setName(e.target.value)
              if (taken) {
                create.reset()
                setSaveError(null)
              }
            }}
            error={taken ? t('errors.topic_name_taken') : fieldError(error, 'name', t)}
          />
        </div>
        {picking && (
          <div className="topic-icon-panel">
            {icon && (
              <button type="button" className="btn btn-quiet topic-icon-clear" onClick={() => setIcon(null)}>
                <CloseIcon width={14} height={14} />
                {t('topics.clearIcon')}
              </button>
            )}
            <EmojiPanel
              isPressed={(e) => e === icon}
              onPick={(e) => {
                setIcon(e)
                setPicking(false)
              }}
            />
          </div>
        )}
        {!taken && error ? <ErrorNotice error={error} /> : null}
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!name.trim()} busy={topic ? saving : create.isPending}>
            {topic ? t('topics.save') : t('topics.create')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** 删话题：消息和文件一起删，删了找不回来。正开着这个话题的话回到所属频道 */
export function DeleteTopicDialog({ topic, open, onClose }: { topic: Conversation; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const remove = useDeleteChannel(() => {
    onClose()
    if (location.pathname.includes(topic.id) && topic.teamId && topic.parentId) {
      navigate(`/t/${topic.teamId}/c/${topic.parentId}`, { replace: true })
    }
  })
  const close = () => {
    remove.reset()
    onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('topics.deleteTitle', { name: topic.name ?? '' })}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate(topic.id)}>
            {t('topics.deleteConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('topics.deleteBody')}</p>
      <ErrorNotice error={remove.error} />
    </Dialog>
  )
}
