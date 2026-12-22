import type { Attachment } from '../api/types'
import { isMediaAttachment } from './imageGallery'

/** 手机上时间放在气泡的哪里：in 跟在正文最后一行，over 压在图片、视频右下角，under 在贴纸、语音、文件、卡片下面 */
export type StampPlace = 'in' | 'over' | 'under'

/** 单张图最多显示这么大（和 .attachment-images.is-single 一样） */
const SINGLE_MAX = 340
/** 图显示出来比这还窄、还矮，时间压上去放不下 */
const MIN_WIDTH = 110
const MIN_HEIGHT = 60

/** bare：没有气泡底色（只有附件，或者贴纸） */
export function stampPlace(bare: boolean, sticker: boolean, attachments: Attachment[]): StampPlace {
  if (!bare) return 'in'
  if (sticker || attachments.length === 0 || !attachments.every(isMediaAttachment)) return 'under'
  const [only] = attachments
  if (attachments.length === 1 && only.width && only.height) {
    const scale = Math.min(1, SINGLE_MAX / only.width, SINGLE_MAX / only.height)
    if (only.width * scale < MIN_WIDTH || only.height * scale < MIN_HEIGHT) return 'under'
  }
  return 'over'
}
