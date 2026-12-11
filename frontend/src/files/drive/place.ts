import type { TFunction } from 'i18next'
import type { LocatedItem } from '../../api/drive'

/** 一项在哪：我的文件 › 文件夹、团队 › #频道、谁分享的 */
export function placeText(x: LocatedItem, t: TFunction) {
  const path = x.place.path.map((c) => c.name)
  const root =
    x.place.kind === 'channel'
      ? [x.place.channel?.teamName, x.place.channel?.name ? `#${x.place.channel.name}` : null].filter(Boolean).join(' › ')
      : x.place.kind === 'shared'
        ? t('drive.sharedBy', { name: x.place.ownerName ?? t('chat.formerMember') })
        : t('drive.mine')
  return [root, ...path].join(' › ')
}

/** 打开一项所在的文件夹 */
export function placeHref(x: LocatedItem) {
  const parent = x.item.parentId
  if (parent) return `/files/drive/${parent}`
  if (x.place.kind === 'channel' && x.place.channel) return `/files/channel/${x.place.channel.id}`
  return x.place.kind === 'shared' ? '/files/shared' : '/files/drive'
}
