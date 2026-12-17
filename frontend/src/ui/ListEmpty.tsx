import type { ReactNode } from 'react'

/**
 * 列表空着时（文件、回收站、日程……）：一个图标加一句话，放在中间。和聊天、动态右边空着时（.pane-empty）一个样子，小一号
 */
export function ListEmpty({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="list-empty">
      <span className="list-empty-icon" aria-hidden="true">{icon}</span>
      <p>{children}</p>
    </div>
  )
}
