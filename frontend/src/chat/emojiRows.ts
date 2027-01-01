// 表情面板分块画：一打开先画看得见的几块，别的先占着高度，趁空闲一块一块补上。画过的不拆掉：
// 试过滚到哪画到哪、离开就拆，慢手机上滚动会卡（2027-01-01）。没画的占着高度，滚动条、跳到分类都和全画出来时一样。

/** 量出来的格子：一行几个、一行多高、分类标题多高。'all' 是量不出来（测试里没有排版），全画 */
export type GridLayout = { cols: number; row: number; heading: number } | 'all'

/** 一块几行 */
const ROWS = 4

/** 一块：id 是整个面板里第几块，top 是离最上面多远 */
export interface Chunk {
  id: number
  list: string[]
  top: number
  height: number
}

/** 每个分类切成几块 */
export function planChunks(lists: string[][], layout: GridLayout): Chunk[][] {
  let id = 0
  if (layout === 'all') return lists.map((list) => (list.length ? [{ id: id++, list, top: 0, height: 0 }] : []))
  const size = layout.cols * ROWS
  let top = 0
  return lists.map((list) => {
    top += layout.heading
    const chunks: Chunk[] = []
    for (let from = 0; from < list.length; from += size) {
      const part = list.slice(from, from + size)
      const height = Math.ceil(part.length / layout.cols) * layout.row
      chunks.push({ id: id++, list: part, top, height })
      top += height
    }
    return chunks
  })
}

/** 滚到 scroll 时要画的块：看得见的，上下各再多 spare 屏 */
export function chunksAt(plan: Chunk[][], scroll: number, height: number, spare = 0.5): number[] {
  const from = scroll - height * spare
  const to = scroll + height * (1 + spare)
  return plan.flat().filter((c) => c.height === 0 || (c.top < to && c.top + c.height > from)).map((c) => c.id)
}

export const sameLayout = (a: GridLayout | null, b: GridLayout) =>
  a === b || (a !== null && a !== 'all' && b !== 'all' && a.cols === b.cols && a.row === b.row && a.heading === b.heading)
