/** 左栏方块右上角的未读数（0 不显示）。读屏软件靠方块自己的名字，这里只是画出来 */
export function RailBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="rail-badge" aria-hidden="true" data-testid="rail-badge">
      {count > 99 ? '99+' : count}
    </span>
  )
}
