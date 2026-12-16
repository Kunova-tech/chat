/**
 * 中间一栏的标题（「聊天」「团队」「设置」…）：电脑上不画出来（竖栏已经标着是哪个），
 * 中间一栏的第一样东西和右边内容区的顶边对齐（2026-12，和团队页统一）。读屏软件还是有这个标题
 */
export function SidebarHeading({ title }: { title: string }) {
  return <h2 className="visually-hidden">{title}</h2>
}
