import type { ReactNode } from 'react'

/** 中间一栏最上面的大标题（「聊天」「团队」「设置」…），右边可以放一个按钮 */
export function SidebarHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="sidebar-heading">
      <h2>{title}</h2>
      {children}
    </div>
  )
}
