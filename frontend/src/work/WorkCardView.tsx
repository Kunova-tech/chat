import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { WorkCard } from '../api/types'
import { useWorkSummary } from '../api/work'
import { PaperclipIcon } from '../ui/icons'
import { BUILT_IN, tint, TONES, type StatusCode } from './rules'
import { dayFormat } from './useWorkText'
import '../styles/workCard.css'

/**
 * 跟着问题一起发的工作：气泡里、输入框上方都是这张小表格，优先级和状态的颜色和「工作」页一样。
 * 是发的时候的样子，以后不跟着变；点名字打开那项工作（在「工作」里看得到的人才有链接）
 */
export function WorkCardView({ card, brief }: { card: WorkCard; brief?: boolean }) {
  const { t, i18n } = useTranslation()
  const { enabled } = useWorkSummary()
  const known = BUILT_IN.some((l) => l.id === card.priority)
  const status = (card.status in TONES ? card.status : 'doing') as StatusCode
  return (
    <div className={`work-card${brief ? ' is-brief' : ''}`} style={tint(card.color)}>
      {enabled && !brief ? <Link className="work-card-title" to={`/work?item=${card.itemId}`}>{card.title}</Link> : <strong className="work-card-title">{card.title}</strong>}
      <div className="work-card-facts">
        <b className="is-tinted">{known ? t(`work.priority.${card.priority}`) : card.priority}</b>
        <b className={`is-${TONES[status]}`}>{t(`work.status.${status}`)}</b>
        <span>{t('work.dueOn', { date: dayFormat(i18n.language, { month: 'short', day: 'numeric' })(card.due) })}</span>
      </div>
      {!brief && card.returnReason && <p><b>{t('work.returnReason')}</b>{card.returnReason}</p>}
      {!brief && card.content && <p>{card.content}</p>}
      {!brief && card.files && card.files.length > 0 && (
        <p className="work-card-files"><PaperclipIcon width={14} height={14} aria-hidden="true" />{card.files.join(t('work.listSeparator'))}</p>
      )}
    </div>
  )
}
