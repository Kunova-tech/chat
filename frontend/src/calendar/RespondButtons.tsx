import { useTranslation } from 'react-i18next'
import { useRespondToEvent, type CalendarEvent } from '../api/calendar'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'

/**
 * 「参加 / 不参加」：当前的选择高亮，可以再改。组织者自己没有这两个按钮。
 * compact：事件方块和手机列表里用的小按钮（只在还没回复时显示，回复完就收起）
 */
export function RespondButtons({ event, compact = false }: { event: CalendarEvent; compact?: boolean }) {
  const { t } = useTranslation()
  const respond = useRespondToEvent()
  if (event.myResponse === 'organizer') return null
  if (compact && event.myResponse !== 'pending') return null
  const choose = (response: 'accepted' | 'declined') => respond.mutate({ eventId: event.eventId, response })
  const size = compact ? 'small' : 'normal'
  return (
    <>
      <div className={`cal-respond${compact ? ' is-compact' : ''}`} role="group" aria-label={t('calendar.respond.label')}>
        <Button
          size={size}
          variant={event.myResponse === 'accepted' ? 'primary' : 'quiet'}
          aria-pressed={event.myResponse === 'accepted'}
          disabled={respond.isPending}
          onClick={() => choose('accepted')}
        >
          {t('calendar.respond.accept')}
        </Button>
        <Button
          size={size}
          variant={event.myResponse === 'declined' ? 'primary' : 'quiet'}
          aria-pressed={event.myResponse === 'declined'}
          disabled={respond.isPending}
          onClick={() => choose('declined')}
        >
          {t('calendar.respond.decline')}
        </Button>
      </div>
      <ErrorNotice error={respond.error} />
    </>
  )
}
