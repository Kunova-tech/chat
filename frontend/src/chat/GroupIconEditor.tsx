import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { deleteGroupIcon, uploadGroupIcon } from '../api/chats'
import { patchConversation } from '../api/conversations'
import type { Conversation } from '../api/types'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { CropFrame } from '../profile/AvatarEditor'
import { ACCEPT, MAX_BYTES, OUT, VIEW, decode, paint, uploadError, type Crop } from '../profile/cropImage'
import { minZoom } from '../profile/cropSquare'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { CameraIcon } from '../ui/icons'
import { ConversationAvatar } from './ConversationAvatar'
import type { MemberMap } from './names'

/** 群信息页顶部的大图标：手机上居中一大块，电脑上在横幅里，小一点（和频道页一样大） */
const HERO_SIZE = { mobile: 96, desktop: 80 }

/**
 * 群信息页最上面的一块：大群图标（没有就是成员头像拼的）、群名和人数（children）、「更换图标」和「移除」。
 * 手机和窄的时候居中从上往下排；电脑上够宽时是一条横幅，按钮在最右边。
 * 选好图片后和个人头像一样在弹窗里拖动、缩放选一个正方形，浏览器裁成 512×512 JPEG 再上传。
 * 换好、移除后马上改缓存里的会话；其他成员和自己的其他设备靠 conversation.icon 推送
 */
export function GroupIconEditor({
  conversation: c,
  members,
  meId,
  title,
  readOnly = false,
  children,
}: {
  conversation: Conversation
  members: MemberMap
  meId: string
  title: string
  /** 群锁定了、自己不是群主或管理员：只显示图标，不能换 */
  readOnly?: boolean
  /** 放在大图标和「更换图标」按钮之间（群信息页的群名和人数） */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const size = useMobileShell() ? HERO_SIZE.mobile : HERO_SIZE.desktop
  if (readOnly) {
    return (
      <div className="group-hero">
        <ConversationAvatar conversation={c} members={members} meId={meId} title={title} size={size} />
        <div className="group-hero-text">
          {children}
          <p className="field-hint group-hero-note">{t('chat.groupLockedHint')}</p>
        </div>
      </div>
    )
  }
  return (
    <GroupIconEditable conversation={c} members={members} meId={meId} title={title} size={size}>
      {children}
    </GroupIconEditable>
  )
}

function GroupIconEditable({
  conversation: c,
  members,
  meId,
  title,
  size,
  children,
}: {
  conversation: Conversation
  members: MemberMap
  meId: string
  title: string
  size: number
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [crop, setCrop] = useState<Crop | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)

  // 换了图片、关掉弹窗、离开时放掉解码好的图片（和 AvatarEditor 一样不用 effect 跟着 crop 走，免得 StrictMode 多跑一次清理）
  const decoded = useRef<ImageBitmap | null>(null)
  const release = (next: ImageBitmap | null = null) => {
    decoded.current?.close()
    decoded.current = next
  }
  useEffect(() => () => decoded.current?.close(), [])

  const setIcon = (iconUrl: string | null) => patchConversation(client, c.id, (x) => ({ ...x, iconUrl }))

  async function chosen(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!ACCEPT.includes(file.type)) return setPickError(t('profile.avatar.wrongType'))
    if (file.size > MAX_BYTES) return setPickError(t('profile.avatar.tooBig'))
    setPickError(null)
    try {
      const image = await decode(file)
      release(image)
      setSaveError(null)
      setCrop({ bitmap: image, zoom: minZoom(image, VIEW.size), offset: { x: 0, y: 0 } })
    } catch {
      setPickError(t('profile.avatar.invalidImage'))
    }
  }

  function closeEditor() {
    setCrop(null)
    release()
    setBusy(false)
  }

  async function save() {
    if (!crop) return
    setSaveError(null)
    setBusy(true)
    const canvas = document.createElement('canvas')
    canvas.width = OUT
    canvas.height = OUT
    const blob = paint(canvas, crop, OUT)
      ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
      : null
    if (!blob) {
      setBusy(false)
      return setSaveError(t('profile.avatar.invalidImage'))
    }
    const image = crop.bitmap
    try {
      const { iconUrl } = await uploadGroupIcon(c.id, blob)
      setIcon(iconUrl)
      // 上传途中关了弹窗又选了另一张：传完不要把新弹窗也关掉
      if (decoded.current === image) closeEditor()
    } catch (error) {
      setBusy(false)
      setSaveError(uploadError(error, t))
    }
  }

  async function remove() {
    setPickError(null)
    setRemoving(true)
    try {
      await deleteGroupIcon(c.id)
      setIcon(null)
    } catch {
      setPickError(t('chat.groupIconRemoveFailed'))
    } finally {
      setRemoving(false)
    }
  }

  return (
    <div className="group-hero">
      {/* 点图标也能换（右下角小相机提示）；给鼠标用，读屏软件和键盘用下面的按钮，免得同一个操作读两遍 */}
      <button
        type="button"
        className="avatar-pick group-hero-pick"
        tabIndex={-1}
        aria-hidden="true"
        title={t('chat.groupIconHint')}
        onClick={() => input.current?.click()}
      >
        <ConversationAvatar conversation={c} members={members} meId={meId} title={title} size={size} />
        <span className="group-hero-camera">
          <CameraIcon width={16} height={16} />
        </span>
      </button>
      <div className="group-hero-text">{children}</div>
      <div className="avatar-actions group-hero-actions">
        <Button variant="quiet" size="small" onClick={() => input.current?.click()}>
          {c.iconUrl ? t('chat.groupIconChange') : t('chat.groupIconUpload')}
        </Button>
        {c.iconUrl && (
          <Button variant="quiet" size="small" busy={removing} onClick={() => void remove()}>
            {t('chat.groupIconRemove')}
          </Button>
        )}
      </div>
      <div role="alert">{pickError && <div className="notice notice-error">{pickError}</div>}</div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT.join(',')}
        aria-label={t('chat.groupIcon')}
        hidden
        onChange={(e) => void chosen(e)}
      />
      <Dialog
        open={crop !== null}
        title={t('chat.groupIconEditTitle')}
        onClose={closeEditor}
        actions={
          <>
            <Button variant="quiet" onClick={closeEditor}>
              {t('common.cancel')}
            </Button>
            <Button busy={busy} onClick={() => void save()}>
              {busy ? t('profile.avatar.saving') : t('profile.avatar.save')}
            </Button>
          </>
        }
      >
        {crop && <CropFrame crop={crop} onChange={setCrop} square />}
        {saveError && (
          <div className="notice notice-error" role="alert">
            {saveError}
          </div>
        )}
      </Dialog>
    </div>
  )
}
