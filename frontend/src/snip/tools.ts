import { ArrowUpRightIcon, BrushIcon, CropIcon, MosaicIcon, SquareIcon, TextIcon } from '../ui/icons'
import type { Tool } from './shapes'

/** 编辑器的工具，按顶栏的顺序：裁剪、方框、箭头、画笔、文字、马赛克（发图预览的顶栏也排这一排） */
export const TOOLS: { tool: Tool; Icon: typeof CropIcon }[] = [
  { tool: 'crop', Icon: CropIcon },
  { tool: 'rect', Icon: SquareIcon },
  { tool: 'arrow', Icon: ArrowUpRightIcon },
  { tool: 'pen', Icon: BrushIcon },
  { tool: 'text', Icon: TextIcon },
  { tool: 'mosaic', Icon: MosaicIcon },
]
