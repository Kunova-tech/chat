import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { api } from '../api/client'
import { useDriveItem } from '../api/drive'
import type { Conversation, MessagePage } from '../api/types'
import { FullPageLoading } from '../app/FullPageLoading'
import { OfflineEditsNote } from '../app/OfflineEditsNote'
import { FilePane } from '../chat/FilePane'
import { usePeopleMap } from '../chat/names'
import type { OpenedFile } from '../chat/openFile'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { closeApart, useTellClosed } from './apart'
import { ShareDialog, SendToChatDialog } from './drive/DriveDialogs'
import { DrivePreview, type PreviewPanel } from './drive/DrivePreview'
import { placeText } from './drive/place'
import '../styles/chat.css'
import '../styles/files.css'

/**
 * 一个文件占一整个标签页（桌面版是一个窗口），外面没有聊天室的竖栏和列表（ADR-0043）。
 * 不连实时推送：在线状态、通知都归原来那个 Chat 页面管
 */
function useApart(name: string | undefined) {
  const navigate = useNavigate()
  useTellClosed()
  // 标签页上写文件名，开了几个时分得清
  useEffect(() => {
    if (name) document.title = name
  }, [name])
  return () => closeApart(() => navigate('/files', { replace: true }))
}

function Gone({ title, error, onClose }: { title: string; error: unknown; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <main className="page page-narrow page-centered">
      <h1 className="page-title">{title}</h1>
      <ErrorNotice error={error} />
      <Button variant="quiet" onClick={onClose}>{t('common.close')}</Button>
    </main>
  )
}

/** /open/file/:itemId：「文件」页里的 */
export function OpenedDriveFile() {
  const { t } = useTranslation()
  const { itemId = '' } = useParams()
  const panel = useSearchParams()[0].get('panel')
  const me = useMe().data
  const found = useDriveItem(itemId)
  const [dialog, setDialog] = useState<'send' | 'share' | null>(null)
  const item = found.data?.item
  const close = useApart(item?.name)
  if (!item) return found.isError ? <Gone title={t('drive.gone')} error={found.error} onClose={close} /> : <FullPageLoading />
  return (
    <>
      <OfflineEditsNote />
      <DrivePreview
        apart
        items={[item]}
        index={0}
        where={placeText(found.data!, t)}
        panel={panel === 'comments' || panel === 'versions' ? (panel as PreviewPanel) : null}
        onIndex={() => undefined}
        onClose={close}
        onSend={() => setDialog('send')}
        onShare={item.ownerId === me?.id && !item.channelId ? () => setDialog('share') : undefined}
      />
      {dialog === 'send' && <SendToChatDialog items={[item]} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <ShareDialog item={item} onClose={() => setDialog(null)} onSendToChat={() => setDialog('send')} />}
    </>
  )
}

/** /open/chat/:conversationId/:seq/:fileId：聊天里的。seq 是那条消息的号，page、sheet、cell 是打开到哪里 */
export function OpenedChatFile() {
  const { t } = useTranslation()
  const { conversationId = '', seq = '', fileId = '' } = useParams()
  const [params] = useSearchParams()
  const found = useQuery({
    queryKey: ['opened-file', conversationId, seq, fileId],
    queryFn: async () => {
      const [conversation, page] = await Promise.all([
        api<Conversation>(`/api/conversations/${conversationId}`),
        api<MessagePage>(`/api/conversations/${conversationId}/messages?before=${Number(seq) + 1}&limit=1`),
      ])
      const message = page.messages.find((m) => m.seq === Number(seq))
      const file = message?.attachments.find((a) => a.id === fileId)
      if (!message || !file) return null
      const opened: OpenedFile = {
        file,
        source: { messageId: message.id, seq: message.seq, senderId: message.senderId, sentAt: message.createdAt },
        place: { page: Number(params.get('page')) || undefined, sheet: params.get('sheet') ?? undefined, cell: params.get('cell') ?? undefined },
        at: 1,
      }
      return { teamId: conversation.teamId, opened }
    },
    // 看着、改着的时候不换：有没有新的一版由 FilePane 自己问
    staleTime: Infinity,
  })
  const close = useApart(found.data?.opened.file.fileName)
  if (found.isPending) return <FullPageLoading />
  if (!found.data) return <Gone title={t('openFile.gone')} error={found.error} onClose={close} />
  return <ChatFile conversationId={conversationId} {...found.data} onClose={close} />
}

function ChatFile({ conversationId, teamId, opened, onClose }: { conversationId: string; teamId: string | null; opened: OpenedFile; onClose: () => void }): ReactNode {
  const members = usePeopleMap(teamId)
  return (
    <main className="opened-file">
      <OfflineEditsNote />
      <FilePane apart conversationId={conversationId} opened={opened} members={members} phone={false} wide={false} alone canQuote={false}
        onWide={() => undefined} onClose={onClose} />
    </main>
  )
}
