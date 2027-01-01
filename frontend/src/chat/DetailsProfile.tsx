import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { usePresenceOf } from '../api/conversations'
import { attachmentUrl, formatSize, thumbnailUrl } from '../api/files'
import type { PinnedMessage } from '../api/types'
import { usePeople } from '../api/users'
import { useStartCall } from '../calls/useStartCall'
import { errorMessage } from '../lib/errors'
import { departmentLabels, telHref } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { BuildingIcon, DownloadIcon, FileIcon, MailIcon, PhoneIcon, PinIcon, VideoIcon } from '../ui/icons'
import type { SharedFile } from './detailsPanelState'
import { EmojiText } from './EmojiImg'
import { filePicture } from './imageMenu'
import { MenuImage } from './MenuImage'
import { displayName, type MemberMap } from './names'
import { presenceDotClass } from './presence'
import { stickerLabel } from './stickerText'
import { usePresenceText } from './usePresenceText'

/**
 * 私聊详情面板最上面的个人资料（像 Teams 的 Employee Profile）：大头像带状态点、名字、状态文字，右边语音、视频两个按钮；
 * 下面一行一项：部门、邮箱、电话。点头像或名字打开完整的资料卡（空闲忙碌、建群聊在那里）
 */
export function DmProfile({ userId, conversationId, onOpenCard }: { userId: string; conversationId: string; onOpenCard: () => void }) {
  const { t, i18n } = useTranslation()
  const person = usePeople([userId]).data?.find((p) => p.id === userId)
  const status = usePresenceOf(userId)
  const statusText = usePresenceText(userId, status, person !== undefined && person.active !== false)
  const call = useStartCall()
  if (!person) return <p className="details-empty">{t('common.loading')}</p>
  const inactive = person.active === false
  const dept = departmentLabels(person, i18n.language).join(t('chat.nameSeparator'))
  const phone = inactive ? null : person.phone
  return (
    <section className="details-section details-profile">
      <div className="details-profile-top">
        <button type="button" className="details-profile-avatar" aria-label={t('details.profile')} onClick={onOpenCard}>
          <Avatar name={person.displayName} seed={person.id} size={56} src={person.avatarUrl} />
          {!inactive && <span className={presenceDotClass(status)} aria-hidden="true" />}
        </button>
        <div className="details-profile-text">
          <button type="button" className="details-profile-name" title={person.displayName} onClick={onOpenCard}>
            {person.displayName}
          </button>
          <span className={`details-profile-status is-${inactive ? 'inactive' : status}`}>
            {inactive ? t('chat.cardDeactivated') : statusText}
          </span>
        </div>
        {!inactive && (
          <div className="details-profile-calls">
            <button type="button" className="details-profile-call" aria-label={t('calls.voiceCall')} title={t('calls.voiceCall')} disabled={call.busy} onClick={() => void call.begin(conversationId, 'voice')}>
              <PhoneIcon />
            </button>
            <button type="button" className="details-profile-call" aria-label={t('calls.videoCall')} title={t('calls.videoCall')} disabled={call.busy} onClick={() => void call.begin(conversationId, 'video')}>
              <VideoIcon />
            </button>
          </div>
        )}
      </div>
      {Boolean(call.notice || call.error) && (
        <div className="notice notice-error" role="alert">
          {call.notice ?? errorMessage(call.error, t)}
        </div>
      )}
      <dl className="details-facts">
        {dept && (
          <div className="details-fact">
            <dt>
              <BuildingIcon aria-hidden="true" />
              {t('details.department')}
            </dt>
            <dd>{dept}</dd>
          </div>
        )}
        <div className="details-fact">
          <dt>
            <MailIcon aria-hidden="true" />
            {t('chat.cardEmail')}
          </dt>
          <dd>
            <a href={`mailto:${person.email}`} title={person.email}>{person.email}</a>
          </dd>
        </div>
        {phone && (
          <div className="details-fact">
            <dt>
              <PhoneIcon aria-hidden="true" />
              {t('chat.cardPhone')}
            </dt>
            <dd>
              <a href={telHref(phone)}>{phone}</a>
            </dd>
          </div>
        )}
      </dl>
    </section>
  )
}

/** 「共享的文件」一行：缩略图、名字，下面「PNG · 1.4 MB · 今天」，右边下载按钮（点行本身跳到那条消息） */
export function SharedFileRow({ file: f, when, onOpen }: { file: SharedFile; when: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation()
  const dot = f.fileName.lastIndexOf('.')
  const ext = dot > 0 ? f.fileName.slice(dot + 1).toUpperCase() : ''
  return (
    <li className="details-file-item">
      <button type="button" className="details-row details-file" onClick={onOpen}>
        {f.thumbnail ? (
          <MenuImage picture={f.image ? filePicture(f.id) : null} className="details-thumb" src={thumbnailUrl(f.id)} loading="lazy" />
        ) : (
          <span className="details-file-icon">
            <FileIcon />
          </span>
        )}
        <span className="details-event-text">
          <span className="name-clip" title={f.fileName}>
            {f.fileName}
          </span>
          <span className="details-meta">{[ext, formatSize(f.size, i18n.language), when].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
      <a className="details-file-download" href={attachmentUrl(f)} download={f.fileName} aria-label={t('details.download', { name: f.fileName })} title={t('details.download', { name: f.fileName })}>
        <DownloadIcon />
      </a>
    </li>
  )
}

/** 置顶消息最多列这么多，多的点「全部」切到「置顶」分页 */
const PINS_SHOWN = 3

/** 「置顶消息」：图钉、开头一段字，下面「谁 · 几月几日 几点」，点了跳到那条消息 */
export function PinnedSection({ pins, members, lang }: { pins: PinnedMessage[]; members: MemberMap; lang: string }) {
  const { t } = useTranslation()
  const [, setParams] = useSearchParams()
  const jump = (p: PinnedMessage) =>
    setParams(
      (q) => {
        q.set('m', p.messageId)
        q.set('seq', String(p.seq))
        return q
      },
      { replace: true },
    )
  return (
    <section className="details-section">
      <div className="details-section-head">
        <h3 className="details-section-title">{t('details.pinned')}</h3>
        {pins.length > 0 && (
          <button type="button" className="details-link" onClick={() => setParams({ tab: 'pins' })}>
            {t('details.viewAll')}
          </button>
        )}
      </div>
      {pins.length === 0 ? (
        <p className="details-empty">{t('details.noPins')}</p>
      ) : (
        <ul className="details-list">
          {pins.slice(0, PINS_SHOWN).map((p) => {
            const d = new Date(p.createdAt)
            const when = `${d.toLocaleDateString(lang, { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}`
            return (
              <li key={p.messageId}>
                <button type="button" className="details-row details-pin" onClick={() => jump(p)}>
                  <PinIcon />
                  <span className="details-event-text">
                    <span className="name-clip">
                      <EmojiText text={p.sticker ? stickerLabel({ emoji: p.excerpt || null }, t) : p.excerpt} />
                    </span>
                    <span className="details-meta">
                      {displayName(members, p.senderId, t)} · {when}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
