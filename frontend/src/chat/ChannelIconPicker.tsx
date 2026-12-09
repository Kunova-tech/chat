import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { updateChannel, upsertConversation } from '../api/conversations'
import type { Conversation } from '../api/types'
import { uploadError } from '../profile/cropImage'
import { Dialog } from '../ui/Dialog'
import { CameraIcon, CloseIcon, HashIcon, LockIcon, SmileIcon, TrashIcon } from '../ui/icons'
import { ChannelIcon } from './ChannelIcon'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { EmojiPanel } from './EmojiPanel'
import { savePicture, useCroppedPicture } from './iconChooser'

/**
 * 管理频道页最上面的大图标。能管的人点它出菜单：选表情、上传图片、移除图片、去掉表情，都是马上生效；别人只看得到
 */
export function ChannelHeroIcon({ conversation: c, editable }: { conversation: Conversation; editable: boolean }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const button = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picture = useCroppedPicture(async (blob) => {
    setError(null)
    await savePicture(client, c.id, { blob, url: '' })
  })
  const fallback = c.isPrivate && !c.isDefault ? <LockIcon width={40} height={40} /> : <HashIcon width={44} height={44} />
  const icon = (
    <span className="channel-hero-icon" aria-hidden="true">
      <ChannelIcon conversation={c} className="channel-hero-pic" fallback={fallback} />
    </span>
  )
  if (!editable) return icon

  const run = (job: () => Promise<unknown>) => {
    setError(null)
    job().catch((e: unknown) => setError(uploadError(e, t)))
  }
  const setEmoji = (emoji: string | null) =>
    run(async () => upsertConversation(client, await updateChannel(c.id, { icon: emoji })))
  const items: ConvoMenuItem[] = [
    { key: 'emoji', label: t('chat.iconPickEmoji'), icon: <SmileIcon />, onSelect: () => setPicking(true) },
    { key: 'upload', label: t('chat.iconUpload'), icon: <CameraIcon />, onSelect: picture.pick },
  ]
  if (c.iconUrl) {
    items.push({
      key: 'remove-picture',
      label: t('chat.iconRemovePicture'),
      icon: <TrashIcon />,
      onSelect: () => run(() => savePicture(client, c.id, 'remove')),
    })
  }
  if (c.topicIcon) {
    items.push({ key: 'clear-emoji', label: t('chat.iconClearEmoji'), icon: <CloseIcon />, onSelect: () => setEmoji(null) })
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className="channel-hero-button"
        aria-label={t('chat.channelIcon')}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          setMenu({ x: box.left, y: box.bottom + 4 })
        }}
      >
        {icon}
        <span className="manage-tile-badge" aria-hidden="true">
          <CameraIcon width={13} height={13} />
        </span>
      </button>
      {picture.element}
      {error && (
        <div className="notice notice-error" role="alert">
          {error}
        </div>
      )}
      {menu && (
        <ConvoMenu
          x={menu.x}
          y={menu.y}
          label={t('chat.channelIcon')}
          items={items}
          onClose={(restoreFocus) => {
            setMenu(null)
            if (restoreFocus) button.current?.focus()
          }}
        />
      )}
      <Dialog open={picking} title={t('chat.iconPickEmoji')} onClose={() => setPicking(false)}>
        {c.iconUrl && <p className="field-hint">{t('chat.iconPictureWins')}</p>}
        <div className="topic-icon-panel">
          <EmojiPanel
            focusSearch
            isPressed={(e) => e === c.topicIcon}
            onPick={(e) => {
              setPicking(false)
              setEmoji(e)
            }}
          />
        </div>
      </Dialog>
    </>
  )
}
