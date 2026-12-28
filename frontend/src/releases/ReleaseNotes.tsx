import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReleaseItem } from '../api/releases'
import '../styles/releases.css'

/** 按界面语言挑：英文没写就显示中文；写了英文标题、没写英文说明时不把中文说明混进来 */
function wording(item: ReleaseItem, english: boolean) {
  return english && item.titleEn
    ? { title: item.titleEn, detail: item.detailEn }
    : { title: item.title, detail: item.detail }
}

/** 一版更新：版本号、日期，下面一条条「新增 / 优化 / 修复」。english 不传就跟界面语言（写更新时的预览自己指定） */
export function ReleaseNotes({ version, date, items, mark, english, id, current }: {
  version: string
  date: ReactNode
  items: ReleaseItem[]
  mark?: string
  english?: boolean
  id?: string
  current?: boolean
}) {
  const { t, i18n } = useTranslation()
  const en = english ?? i18n.language.startsWith('en')
  const words = i18n.getFixedT(en ? 'en' : 'zh')
  return (
    <section className={`release${current ? ' is-current' : ''}`} id={id} aria-label={t('releases.version', { version })}>
      <h2 className="release-head">
        <span className="release-version">{version}</span>
        <span className="release-date">{date}</span>
        {mark && <span className="release-mark">{mark}</span>}
      </h2>
      <ul className="release-items">
        {items.map((item, i) => {
          const { title, detail } = wording(item, en)
          return (
            <li key={i} className="release-item">
              <span className={`release-tag is-${item.tag}`}>{words(`releases.tag.${item.tag}`)}</span>
              <div className="release-text">
                <p className="release-title">{title}</p>
                {detail && <p className="release-detail">{detail}</p>}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
