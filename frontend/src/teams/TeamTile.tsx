import { teamInitials } from '../lib/format'

/**
 * 团队的方块：有图标（logo）显示图标，没有显示名字的首字。尺寸、圆角由 className 决定（左栏、手机、管理团队页各不同）。
 * 只是装饰，名字旁边另有文字，读屏软件跳过
 */
export function TeamTile({ team, className }: { team: { name: string; iconUrl?: string | null }; className: string }) {
  return (
    <span className={team.iconUrl ? `${className} has-icon` : className} aria-hidden="true">
      {team.iconUrl ? <img className="team-tile-img" src={team.iconUrl} alt="" draggable={false} /> : teamInitials(team.name)}
    </span>
  )
}
