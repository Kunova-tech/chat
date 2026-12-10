/** 公司名第一个字做的小方块（公司没有上传 logo 的地方） */
export function CompanyLogo({ name, small }: { name: string; small?: boolean }) {
  return (
    <span className={`platform-logo${small ? ' is-small' : ''}`} aria-hidden="true">
      {Array.from(name.trim())[0] ?? '?'}
    </span>
  )
}
