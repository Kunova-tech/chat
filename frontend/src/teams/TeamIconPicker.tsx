import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeleteTeamIcon, useUploadTeamIcon, type AdminTeam } from '../api/teams'
import { ConvoMenu } from '../chat/ConvoMenu'
import { CropFrame } from '../profile/AvatarEditor'
import { ACCEPT, MAX_BYTES, OUT, VIEW, decode, paint, uploadError, type Crop } from '../profile/cropImage'
import { minZoom } from '../profile/cropSquare'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { CameraIcon, TrashIcon } from '../ui/icons'
import { TeamTile } from './TeamTile'

/**
 * 管理团队页顶部的团队方块，点了换图标（logo）：没有图标时直接选图片，有图标时先出菜单「更换图标 / 移除图标」。
 * 选好图片和群图标、个人头像一样在弹窗里拖动、缩放选一个正方形，浏览器裁好再上传。
 * 换好以后团队列表重新拉，团队里的人靠 team.updated 推送跟着变
 */
export function TeamIconPicker({ team }: { team: AdminTeam }) {
  const { t } = useTranslation()
  const upload = useUploadTeamIcon()
  const remove = useDeleteTeamIcon()
  const input = useRef<HTMLInputElement>(null)
  const tile = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [crop, setCrop] = useState<Crop | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 换了图片、关掉弹窗、离开时放掉解码好的图片（和 GroupIconEditor 一样）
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
      await upload.mutateAsync({ teamId: team.id, blob })
      // 上传途中关了弹窗又选了另一张：传完不要把新弹窗也关掉
      if (decoded.current === image) closeEditor()
    } catch (error) {
      setBusy(false)
      setSaveError(uploadError(error, t))
    }
  }

  const pick = () => input.current?.click()

  return (
    <>
      <button
        ref={tile}
        type="button"
        className="manage-tile-button"
        aria-label={t('teams.manageTeam.icon')}
        aria-haspopup={team.iconUrl ? 'menu' : undefined}
        aria-expanded={team.iconUrl ? menu !== null : undefined}
        disabled={remove.isPending}
        onClick={(e) => {
          if (!team.iconUrl) return pick()
          const box = e.currentTarget.getBoundingClientRect()
          setMenu({ x: box.left, y: box.bottom + 4 })
        }}
      >
        <TeamTile team={team} className="manage-tile" />
        <span className="manage-tile-badge" aria-hidden="true">
          <CameraIcon width={13} height={13} />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT.join(',')}
        aria-label={t('teams.manageTeam.iconFile')}
        hidden
        onChange={(e) => void chosen(e)}
      />
      {(pickError || remove.error) && (
        <div className="notice notice-error manage-icon-error" role="alert">
          {pickError ?? t('teams.manageTeam.iconRemoveFailed')}
        </div>
      )}
      {menu && (
        <ConvoMenu
          x={menu.x}
          y={menu.y}
          label={t('teams.manageTeam.icon')}
          items={[
            { key: 'change', label: t('teams.manageTeam.iconChange'), icon: <CameraIcon />, onSelect: pick },
            {
              key: 'remove',
              label: t('teams.manageTeam.iconRemove'),
              icon: <TrashIcon />,
              danger: true,
              onSelect: () => {
                setPickError(null)
                remove.mutate(team.id)
              },
            },
          ]}
          onClose={(restoreFocus) => {
            setMenu(null)
            if (restoreFocus) tile.current?.focus()
          }}
        />
      )}
      <Dialog
        open={crop !== null}
        title={t('teams.manageTeam.iconEditTitle')}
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
    </>
  )
}
