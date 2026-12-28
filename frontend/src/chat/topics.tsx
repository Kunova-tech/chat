import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  conversationPath, updateChannel, upsertConversation, useConversationList, useCreateTopic, useCreateWorkgroup, useDeleteChannel,
} from '../api/conversations'
import type { Conversation } from '../api/types'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { savePicture, useIconChooser } from './iconChooser'
import { topicsOf } from './listRules'
import { topicWords } from './topicHooks'
import { WorkgroupPeoplePicker } from './workgroups'

/*
 * 频道下面的话题（像 Telegram 群里的话题）：频道里分出来的分支，每个话题自己一串消息、自己的未读。
 * 话题的成员就是频道的成员；开话题的人和能管频道的人能改名、换图标、关闭、删除。
 * 工作组（ADR-0035）用同一套弹窗：多一块选人，文字换成「工作组」的
 */

/**
 * 新建话题（不带 topic）或改话题的名字和图标（带 topic）。图标是一个表情，点图标按钮在弹窗里打开表情面板选，可以去掉。
 * channel 是话题或工作组时，新建的是它的子话题（ADR-0037），成员跟着上一级，不用选。
 * workgroup：新建的是工作组（改的时候看 topic.workgroup），下面多一块从频道成员里选人。新建好直接打开它
 */
export function TopicDialog({ channel, topic, workgroup = false, open, onClose }: {
  channel: Conversation
  topic?: Conversation
  workgroup?: boolean
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const isWorkgroup = topic ? !!topic.workgroup : workgroup
  const ns = topic ? topicWords(topic) : workgroup ? 'workgroups' : channel.parentId ? 'subtopics' : 'topics'
  const createTopic = useCreateTopic(channel.id)
  const createWorkgroup = useCreateWorkgroup(channel.id)
  const create = isWorkgroup ? createWorkgroup : createTopic
  const [name, setName] = useState(topic?.name ?? '')
  const [picked, setPicked] = useState<string[]>([])
  const icon = useIconChooser(t(`${ns}.pickIcon`), isWorkgroup)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<unknown>(null)
  // 打开时（或换了要改的话题）把名字和图标重新填好
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const key = open ? (topic?.id ?? 'new') : null
  if (key !== openedFor) {
    setOpenedFor(key)
    if (key) {
      setName(topic?.name ?? '')
      setPicked([])
      icon.reset(topic)
      setSaveError(null)
      createTopic.reset()
      createWorkgroup.reset()
    }
  }

  const error = topic ? saveError : create.error
  const taken = (error as { code?: string } | null)?.code === 'topic_name_taken'
  const resetCreate = () => {
    createTopic.reset()
    createWorkgroup.reset()
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = name.trim()
    if (!clean) return
    if (!topic) {
      const done = {
        onSuccess: async (created: Conversation) => {
          // 图片要等话题建好才能传；传不上话题照样建好，打开后在编辑里再传
          await savePicture(client, created.id, icon.draft).catch(() => undefined)
          onClose()
          navigate(conversationPath(created))
        },
      }
      if (isWorkgroup) createWorkgroup.mutate({ name: clean, icon: icon.emoji, memberIds: picked }, done)
      else createTopic.mutate({ name: clean, icon: icon.emoji }, done)
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      const change: { name?: string; icon?: string | null } = {}
      if (clean !== topic.name) change.name = clean
      if (icon.emoji !== (topic.topicIcon ?? null)) change.icon = icon.emoji
      if (Object.keys(change).length > 0) upsertConversation(client, await updateChannel(topic.id, change))
      await savePicture(client, topic.id, icon.draft)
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
      title={topic ? t(`${ns}.editTitle`) : t(`${ns}.newTitle`, { channel: channel.name ?? '' })}
      onClose={onClose}
    >
      <form onSubmit={(e) => void submit(e)} noValidate>
        {!topic && (
          <p className="dialog-text">
            {t(ns === 'subtopics' && channel.workgroup ? 'subtopics.newLeadWorkgroup' : `${ns}.newLead`, { channel: channel.name ?? '' })}
          </p>
        )}
        <div className="topic-name-row">
          {icon.button}
          <TextField
            label={t(`${ns}.name`)}
            placeholder={t(`${ns}.namePlaceholder`)}
            value={name}
            maxLength={64}
            required
            autoFocus
            onChange={(e) => {
              setName(e.target.value)
              if (taken) {
                resetCreate()
                setSaveError(null)
              }
            }}
            error={taken ? t('errors.topic_name_taken') : fieldError(error, 'name', t)}
          />
        </div>
        {icon.panel}
        {isWorkgroup && !topic && open && <WorkgroupPeoplePicker channel={channel} picked={picked} onChange={setPicked} />}
        {!taken && error ? <ErrorNotice error={error} /> : null}
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!name.trim()} busy={topic ? saving : create.isPending}>
            {topic ? t('topics.save') : t(`${ns}.create`)}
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
  // 里面的子话题跟着一起删：删之前说清楚有几个；正开着其中一个也要回去
  const siblings = useConversationList(topic.teamId).data ?? []
  const subs = topicsOf(siblings, topic.id)
  const [openHere, setOpenHere] = useState(false)
  const remove = useDeleteChannel(() => {
    onClose()
    if (openHere && topic.teamId && topic.parentId) {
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
      title={t(`${topicWords(topic)}.deleteTitle`, { name: topic.name ?? '' })}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={remove.isPending} onClick={() => {
              // 删成功时子话题可能已经从列表里拿掉了，先记下
              setOpenHere([topic, ...subs].some((x) => location.pathname.includes(x.id)))
              remove.mutate(topic.id)
            }}
          >
            {t('topics.deleteConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t(`${topicWords(topic)}.deleteBody`)}</p>
      {subs.length > 0 && <p className="dialog-text">{t('subtopics.deletedToo', { count: subs.length })}</p>}
      <ErrorNotice error={remove.error} />
    </Dialog>
  )
}
