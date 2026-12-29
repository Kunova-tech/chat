import type { SVGProps } from 'react'
import type { GoogleKind } from './googleFile'

const base: SVGProps<SVGSVGElement> = {
  viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round',
}

/** 表格绿、文档蓝、幻灯片橙的小方块（自己画的，不是 Google 的标志） */
export function GoogleBadge({ kind }: { kind: GoogleKind }) {
  return (
    <span className={`google-badge is-${kind}`} aria-hidden="true">
      <svg {...base}>
        {kind === 'sheet' && (
          <>
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <path d="M4 10h16M4 15h16M10 4v16" />
          </>
        )}
        {kind === 'doc' && (
          <>
            <path d="M6 3h8l4 4v14H6z" />
            <path d="M9 11h6M9 14.5h6M9 18h4" />
          </>
        )}
        {kind === 'slide' && (
          <>
            <rect x="3" y="5" width="18" height="12" rx="2" />
            <path d="M12 17v3M8.5 20h7M8 13v-2M12 13V9M16 13v-3" />
          </>
        )}
      </svg>
    </span>
  )
}
