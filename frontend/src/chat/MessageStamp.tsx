import { fullTime, time } from './messageFormat'
import type { StampPlace } from './stampPlace'

/** 手机上气泡右下角的时间（像 Telegram、WhatsApp）：不和名字排在一行，名字多长都不影响它的位置 */
export function MessageStamp({ at, lang, place }: { at: string; lang: string; place: StampPlace }) {
  return (
    <time className={`msg-stamp is-${place}`} dateTime={at} title={fullTime(at, lang)}>
      {time(at, lang)}
    </time>
  )
}
