import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import { MAX_STICKERS, createPack, refreshStickers, uploadSticker, useMyPacks } from '../api/stickers'
import type { StickerInfo } from '../api/types'
import { errorMessage } from '../lib/errors'
import { CropFrame } from '../profile/AvatarEditor'
import { VIEW, decode, type Crop } from '../profile/cropImage'
import { minZoom } from '../profile/cropSquare'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { TextField } from '../ui/Field'
import { SelectMenu } from '../ui/SelectMenu'
import { Switch } from '../ui/Switch'
import { GIF_MAX_BYTES, STICKER_ACCEPT, STICKER_MAX_BYTES, drawSticker, toPng } from './stickerImage'

const NEW = '__new'

/**
 * 打开时才挂上（关掉就卸掉，下次打开从头来）。
 * 做一张贴纸：选图 →（可选）裁成正方形、加白边 → 配一个表情 → 放进自己的某个包（或新建一个）→ 存，或者存好直接发。
 * 图片在浏览器里画成透明背景的 PNG 再上传（stickerImage.ts）。
 * GIF 原样上传（画到画布上只剩第一帧，动图就不动了），所以 GIF 不能裁、不能加白边；服务器发现只有一帧时还是转成 PNG。
 */
export function StickerMaker({ open, onClose, onSend }: {
  open: boolean
  onClose: () => void
  /** 给了就多一个「存好并发送」 */
  onSend?: (sticker: StickerInfo) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const packs = useMyPacks()
  const own = (packs.data ?? []).filter((p) => p.mine)
  const input = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null)
  /** 选的是 GIF：原文件和预览地址 */
  const [gif, setGif] = useState<{ file: File; url: string } | null>(null)
  const [square, setSquare] = useState(false)
  const [crop, setCrop] = useState<Crop | null>(null)
  const [outline, setOutline] = useState(false)
  const [emoji, setEmoji] = useState('')
  const [packChoice, setPackChoice] = useState<string | null>(null)
  const [packName, setPackName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'send' | null>(null)
  const pack = packChoice ?? own[0]?.id ?? NEW
  const target = own.find((p) => p.id === pack)
  const full = target !== undefined && target.stickers.length >= MAX_STICKERS

  // 只在打开时挂上（Composer 里），关掉就整个卸掉；卸掉时放掉解码好的图片
  const latest = useRef<ImageBitmap | null>(null)
  useEffect(() => () => latest.current?.close(), [])
  useEffect(() => () => {
    if (gif) URL.revokeObjectURL(gif.url)
  }, [gif])

  // 预览：画好的贴纸缩到预览框里，下面是棋盘格，看得出哪里透明
  useEffect(() => {
    const out = preview.current
    if (!out || !bitmap || gif) return
    const sticker = drawSticker(bitmap, square ? crop : null, outline)
    const ctx = out.getContext('2d')
    if (!sticker || !ctx) return
    out.width = sticker.width
    out.height = sticker.height
    ctx.clearRect(0, 0, out.width, out.height)
    ctx.drawImage(sticker, 0, 0)
  }, [bitmap, gif, square, crop, outline])

  async function chosen(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!STICKER_ACCEPT.includes(file.type)) return setError(t('stickers.wrongType'))
    if (file.size > STICKER_MAX_BYTES) return setError(t('stickers.tooBig'))
    const isGif = file.type === 'image/gif'
    if (isGif && file.size > GIF_MAX_BYTES) return setError(t('stickers.gifTooBig'))
    setError(null)
    try {
      const image = await decode(file)
      latest.current?.close()
      latest.current = image
      setBitmap(image)
      setGif(isGif ? { file, url: URL.createObjectURL(file) } : null)
      setCrop({ bitmap: image, zoom: minZoom(image, VIEW.size), offset: { x: 0, y: 0 } })
    } catch {
      setError(t('stickers.invalidImage'))
    }
  }

  async function save(send: boolean) {
    if (!bitmap) return
    setError(null)
    setBusy(send ? 'send' : 'save')
    try {
      const canvas = gif ? null : drawSticker(bitmap, square ? crop : null, outline)
      const image = gif ? gif.file : canvas ? await toPng(canvas) : null
      if (!image) throw new ApiError(400, 'invalid_image')
      const packId = pack === NEW ? (await createPack(packName.trim() || t('stickers.defaultPackName'))).id : pack
      // 新建的包先记下来：传图失败再点一次不会又建一个
      if (pack === NEW) setPackChoice(packId)
      const sticker = await uploadSticker(packId, image, emoji.trim() || null)
      void refreshStickers(client)
      if (send) onSend?.(sticker)
      onClose()
    } catch (e) {
      setBusy(null)
      setError(e instanceof ApiError && e.code === 'invalid_image' ? t('stickers.invalidImage') : errorMessage(e, t))
    }
  }

  const packOptions = [
    ...own.map((p) => ({ value: p.id, label: p.name, hint: t('stickers.count', { count: p.stickers.length }) })),
    { value: NEW, label: t('stickers.newPack') },
  ]

  return (
    <Dialog
      open={open}
      title={t('stickers.makerTitle')}
      onClose={onClose}
      className="sticker-maker"
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {onSend && (
            <Button variant="quiet" busy={busy === 'send'} disabled={!bitmap || full || busy !== null} onClick={() => void save(true)}>
              {t('stickers.saveAndSend')}
            </Button>
          )}
          <Button busy={busy === 'save'} disabled={!bitmap || full || busy !== null} onClick={() => void save(false)}>
            {busy === 'save' ? t('stickers.saving') : t('stickers.save')}
          </Button>
        </>
      }
    >
      <input
        ref={input}
        type="file"
        accept={STICKER_ACCEPT.join(',')}
        aria-label={t('stickers.pickImage')}
        hidden
        onChange={(e) => void chosen(e)}
      />
      {!bitmap ? (
        <div className="sticker-maker-pick">
          <Button onClick={() => input.current?.click()}>{t('stickers.pickImage')}</Button>
          <p className="field-hint">{t('stickers.pickHint')}</p>
        </div>
      ) : (
        <div className="sticker-maker-body">
          <div className="sticker-maker-stage">
            {gif ? (
              <img src={gif.url} className="sticker-maker-preview" alt={t('stickers.preview')} />
            ) : (
              <>
                {square && crop ? <CropFrame crop={crop} onChange={setCrop} square /> : null}
                <canvas ref={preview} className={`sticker-maker-preview${square ? ' is-small' : ''}`} role="img" aria-label={t('stickers.preview')} />
              </>
            )}
          </div>
          <div className="sticker-maker-options">
            <Button variant="quiet" size="small" onClick={() => input.current?.click()}>
              {t('stickers.pickOther')}
            </Button>
            {gif ? (
              <p className="field-hint">{t('stickers.gifAsIs')}</p>
            ) : (
              <>
                <Switch checked={square} onChange={setSquare} label={t('stickers.crop')} />
                <Switch checked={outline} onChange={setOutline} label={t('stickers.outline')} />
              </>
            )}
            <TextField
              label={t('stickers.emoji')}
              hint={t('stickers.emojiHint')}
              value={emoji}
              maxLength={16}
              onChange={(e) => setEmoji(e.target.value)}
            />
            <div className="field">
              <span className="field-label">{t('stickers.pack')}</span>
              <SelectMenu value={pack} options={packOptions} label={t('stickers.pack')} onChange={setPackChoice} />
            </div>
            {pack === NEW && (
              <TextField
                label={t('stickers.packName')}
                value={packName}
                placeholder={t('stickers.defaultPackName')}
                maxLength={64}
                onChange={(e) => setPackName(e.target.value)}
              />
            )}
            {full && <p className="field-hint">{t('stickers.full')}</p>}
          </div>
        </div>
      )}
      {error && (
        <div className="notice notice-error" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
