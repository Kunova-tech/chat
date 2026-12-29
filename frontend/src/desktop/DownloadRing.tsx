import type { ReactNode } from 'react'

/** 下载进度的一圈，中间放图标。percent 是 null（不知道一共多大）时转圈 */
export function DownloadRing({ percent, children }: { percent: number | null; children: ReactNode }) {
  return (
    <span className={`download-ring${percent === null ? ' is-unknown' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 40 40">
        <circle className="download-ring-track" cx="20" cy="20" r="18" />
        <circle className="download-ring-bar" cx="20" cy="20" r="18" pathLength={100} strokeDasharray={`${percent ?? 25} 100`} />
      </svg>
      {children}
    </span>
  )
}
