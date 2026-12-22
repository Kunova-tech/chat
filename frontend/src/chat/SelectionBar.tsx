import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useBackClose } from '../native/backStack'
import { downloadable, downloadAttachments } from '../lib/download'
import { isNativeApp } from '../native/bridge'
import { ArrowUpRightIcon, CloseIcon, DownloadIcon, TrashIcon } from '../ui/icons'
import { DeleteMessageDialog } from './DeleteMessageDialog'
import { ForwardDialog } from './ForwardDialog'
import { MAX_SELECTED, useMessageSelection } from './messageSelection'
import { useMessageStore } from './messageStore'

/**
 * 多选时盖在输入框位置的一条（像 Telegram）：左边 ✕ 退出，中间「已选 n 条」，右边「删除」「下载」「转发」。
 * 「下载」把选中消息里的文件（按消息先后，语音除外）存到电脑：一个直接下，几个打成 zip；安卓 App 里不给
 * 手机上贴在屏幕底部；电脑上（inline）就放在输入框的位置，输入框先藏起来，Esc 退出多选。
 * 窄的时候（手机竖着、字调大了）「删除」「下载」只剩图标，「转发」留着字；再窄（一般手机竖着）「转发」也只剩图标。
 * 所以三个按钮的字都要包在 msg-select-label 里，不然藏不掉、会撑出圆按钮。
 * 安卓返回键先退出多选。离开这个会话（组件没了）时也退出
 */
export function SelectionBar({ conversationId, inline = false }: { conversationId: string; inline?: boolean }) {
  const { t } = useTranslation()
  const active = useMessageSelection((s) => s.conversationId === conversationId)
  const ids = useMessageSelection((s) => (s.conversationId === conversationId ? s.ids : null))
  const clear = useMessageSelection((s) => s.clear)
  const [forwarding, setForwarding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const meId = useMe().data?.id
  const [note, setNote] = useState('')
  const loaded = useMessageStore((s) => s.byConversation[conversationId]?.messages)
  useBackClose(active, clear)

  // 换了会话、离开聊天：不再选着
  useEffect(
    () => () => {
      if (useMessageSelection.getState().conversationId === conversationId) useMessageSelection.getState().clear()
    },
    [conversationId],
  )

  // 电脑上按 Esc 退出多选（开着转发之类的弹窗时 Esc 归弹窗）
  useEffect(() => {
    if (!inline || !active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return
      clear()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [inline, active, clear])

  // 「已转发」几秒后自己消失
  useEffect(() => {
    if (!note) return
    const id = window.setTimeout(() => setNote(''), 2500)
    return () => window.clearTimeout(id)
  }, [note])

  // 选中的消息被撤回、删掉了就不算了
  const picked = (loaded ?? []).filter((m) => ids?.includes(m.id) && m.deletedAt === null)
  const files = [...picked].sort((a, b) => a.seq - b.seq).flatMap((m) => m.attachments.filter(downloadable))

  const content = (
    <>
      {active && (
        <div className={inline ? 'msg-select-bar is-inline' : 'msg-select-bar'} role="toolbar" aria-label={t('chat.selectBar')}>
          <button type="button" className="icon-button" aria-label={t('chat.selectCancel')} title={t('chat.selectCancel')} onClick={clear}>
            <CloseIcon width={20} height={20} />
          </button>
          <span className="msg-select-count" role="status">
            {t('chat.selectedCount', { count: picked.length })}
            {picked.length >= MAX_SELECTED && <span className="msg-select-max">{t('chat.selectMax', { max: MAX_SELECTED })}</span>}
          </span>
          <button
            type="button"
            className="msg-select-action is-danger"
            disabled={picked.length === 0}
            aria-label={t('chat.delete')}
            title={t('chat.delete')}
            onClick={() => setDeleting(true)}
          >
            <TrashIcon width={18} height={18} aria-hidden="true" />
            <span className="msg-select-label">{t('chat.delete')}</span>
          </button>
          {!isNativeApp && (
            <button
              type="button"
              className="msg-select-action"
              disabled={files.length === 0}
              aria-label={t('chat.downloadOne')}
              title={files.length > 1 ? t('chat.downloadAll', { count: files.length }) : t('chat.downloadOne')}
              onClick={() => downloadAttachments(files.map((a) => a.id))}
            >
              <DownloadIcon width={18} height={18} aria-hidden="true" />
              <span className="msg-select-label">{t('chat.downloadOne')}</span>
            </button>
          )}
          <button
            type="button"
            className="msg-select-action"
            disabled={picked.length === 0}
            aria-label={t('chat.forward')}
            title={t('chat.forward')}
            onClick={() => setForwarding(true)}
          >
            <ArrowUpRightIcon width={18} height={18} aria-hidden="true" />
            <span className="msg-select-label">{t('chat.forward')}</span>
          </button>
        </div>
      )}
      {forwarding && (
        <ForwardDialog
          messages={picked}
          onClose={(count) => {
            setForwarding(false)
            if (count > 0) {
              clear()
              setNote(t('chat.forwarded', { count }))
            }
          }}
        />
      )}
      {deleting && meId && (
        <DeleteMessageDialog messages={picked} meId={meId} open onClose={() => setDeleting(false)} onDone={clear} />
      )}
      {note && (
        <p className="msg-select-note" role="status">
          {note}
        </p>
      )}
    </>
  )
  return inline ? content : createPortal(content, document.body)
}
