import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { QueryClient } from '@tanstack/react-query'
import { deleteConversationIcon, patchConversation, uploadConversationIcon } from '../api/conversations'
import type { Conversation } from '../api/types'
import { CropFrame } from '../profile/AvatarEditor'
import { ACCEPT, MAX_BYTES, OUT, VIEW, decode, paint, uploadError, type Crop } from '../profile/cropImage'
import { minZoom } from '../profile/cropSquare'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { CameraIcon, CloseIcon, TrashIcon } from '../ui/icons'
import { EmojiPanel } from './EmojiPanel'
import { ChannelIcon } from './ChannelIcon'

/*
 * 频道和话题的图标：一个表情，或者上传一张图片（两样都有时显示图片）。管理频道页的大图标在 ChannelIconPicker.tsx。
 * 图片和群图标、团队图标一样：选好在弹窗里拖动、缩放选一个正方形，浏览器裁成 512×512 JPEG 再上传。
 * 只有能管的人能换（频道的建立人、负责人；话题再加上开话题的人），别人只看得到
 */

/** 弹窗里还没存的图片：新选的（blob 和预览地址），或者要删掉；null 是不动 */
export type PictureDraft = { blob: Blob; url: string } | 'remove' | null

/** 建好、存好以后把图片换上或删掉，缓存跟着改（别的成员靠 conversation.icon 推送） */
export async function savePicture(client: QueryClient, conversationId: string, draft: PictureDraft) {
  if (draft === 'remove') {
    await deleteConversationIcon(conversationId)
    patchConversation(client, conversationId, (c) => ({ ...c, iconUrl: null }))
  } else if (draft) {
    const { iconUrl } = await uploadConversationIcon(conversationId, draft.blob)
    patchConversation(client, conversationId, (c) => ({ ...c, iconUrl }))
  }
}

/**
 * 选图片 → 裁正方形的弹窗。pick() 打开选文件，element 放进页面（隐藏的文件框、裁图弹窗、选错文件的提示）。
 * 裁好交给 onCropped（可以是上传，失败时弹窗留着显示原因）
 */
export function useCroppedPicture(onCropped: (blob: Blob) => Promise<void> | void) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [crop, setCrop] = useState<Crop | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // 换了图片、关掉弹窗、离开时放掉解码好的图片
  const decoded = useRef<ImageBitmap | null>(null)
  const release = (next: ImageBitmap | null = null) => {
    decoded.current?.close()
    decoded.current = next
  }
  useEffect(() => () => decoded.current?.close(), [])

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

  function close() {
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
    const blob = paint(canvas, crop, OUT) ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9)) : null
    if (!blob) {
      setBusy(false)
      return setSaveError(t('profile.avatar.invalidImage'))
    }
    const image = crop.bitmap
    try {
      await onCropped(blob)
      // 上传途中关了弹窗又选了另一张：传完不要把新弹窗也关掉
      if (decoded.current === image) close()
    } catch (error) {
      setBusy(false)
      setSaveError(uploadError(error, t))
    }
  }

  const element = (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT.join(',')}
        aria-label={t('chat.iconFile')}
        hidden
        onChange={(e) => void chosen(e)}
      />
      {pickError && (
        <div className="notice notice-error" role="alert">
          {pickError}
        </div>
      )}
      <Dialog
        open={crop !== null}
        title={t('chat.iconCropTitle')}
        onClose={close}
        actions={
          <>
            <Button variant="quiet" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button busy={busy} onClick={() => void save()}>
              {busy ? t('profile.avatar.saving') : t('chat.iconUse')}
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
    </>
  )
  return { pick: () => input.current?.click(), element }
}

/**
 * 新建、编辑频道和话题的弹窗里的图标：button 放在名字左边，点了展开 panel（放在名字那一行下面）：
 * 上面一排「上传图片」「移除图片」「去掉表情」，下面表情面板。值（emoji、picture）存在这里，建好、存好时外面交给服务器。
 * workgroup：工作组没选图标时按钮上是「两个人」，不是 #
 */
export function useIconChooser(label: string, workgroup = false) {
  const { t } = useTranslation()
  const [emoji, setEmoji] = useState<string | null>(null)
  const [existing, setExisting] = useState<string | null>(null)
  const [draft, setDraftState] = useState<PictureDraft>(null)
  const [open, setOpen] = useState(false)
  const setDraft = (next: PictureDraft) => {
    setDraftState((old) => {
      if (old && old !== 'remove') URL.revokeObjectURL(old.url)
      return next
    })
  }
  const picture = useCroppedPicture((blob) => {
    setDraft({ blob, url: URL.createObjectURL(blob) })
    setOpen(false)
  })
  const pictureUrl = draft === 'remove' ? null : (draft?.url ?? existing)

  /** 打开弹窗时填好（编辑时是现在的表情和图片） */
  const reset = (c?: Pick<Conversation, 'topicIcon' | 'iconUrl'>) => {
    setEmoji(c?.topicIcon ?? null)
    setExisting(c?.iconUrl ?? null)
    setDraft(null)
    setOpen(false)
  }

  const button = (
    <button
      type="button"
      className="topic-icon-pick"
      aria-label={label}
      title={label}
      aria-expanded={open}
      onClick={() => setOpen((o) => !o)}
    >
      <ChannelIcon conversation={{ topicIcon: emoji, iconUrl: pictureUrl, workgroup }} />
    </button>
  )
  const panel = (
    <>
      {picture.element}
      {open && (
        <div className="topic-icon-panel">
          <div className="icon-panel-actions">
            <Button type="button" variant="quiet" size="small" onClick={picture.pick}>
              <CameraIcon width={14} height={14} />
              {t('chat.iconUpload')}
            </Button>
            {pictureUrl && (
              <Button type="button" variant="quiet" size="small" onClick={() => setDraft(existing ? 'remove' : null)}>
                <TrashIcon width={14} height={14} />
                {t('chat.iconRemovePicture')}
              </Button>
            )}
            {emoji && (
              <Button type="button" variant="quiet" size="small" className="topic-icon-clear" onClick={() => setEmoji(null)}>
                <CloseIcon width={14} height={14} />
                {t('chat.iconClearEmoji')}
              </Button>
            )}
          </div>
          {pictureUrl && <p className="field-hint">{t('chat.iconPictureWins')}</p>}
          <EmojiPanel
            isPressed={(e) => e === emoji}
            onPick={(e) => {
              setEmoji(e)
              setOpen(false)
            }}
          />
        </div>
      )}
    </>
  )
  return { emoji, draft, button, panel, reset }
}

