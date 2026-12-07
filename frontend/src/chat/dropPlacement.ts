import { arrayMove } from '@dnd-kit/sortable'

/** 拖到置顶里某一项上，会落在哪：afterId 是它前面那一项（null 是最上面），side 是相对目标项落在哪一边 */
export interface Landing {
  afterId: string | null
  side: 'before' | 'after'
}

/**
 * 落点规则，放手时用它决定发什么，拖动时也用它画线，两边不会对不上：
 * - 置顶里的项拖到另一项上：往下拖落在它后面，往上拖落在它前面（和 arrayMove 一样）；
 * - 从外面（最近、频道）拖进来：落在那一项的下半边就放它后面，上半边放它前面（below 表示在下半边）。
 */
export function landingOn(pinnedIds: string[], id: string, overId: string, below: boolean): Landing {
  const from = pinnedIds.indexOf(id)
  const to = pinnedIds.indexOf(overId)
  if (from >= 0) {
    const next = arrayMove(pinnedIds, from, to)
    return { afterId: next[next.indexOf(id) - 1] ?? null, side: from < to ? 'after' : 'before' }
  }
  return { afterId: pinnedIds[to + (below ? 1 : 0) - 1] ?? null, side: below ? 'after' : 'before' }
}
