import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { CloseIcon, PlayIcon, ScissorsIcon } from '../ui/icons'
import { fixInfiniteDuration } from './videoDuration'
import { formatClock } from './voice'

// 输入框里还没发出去的视频：小封面（第一帧）带播放键，点了先在本机看一遍再决定发不发。
// 用的是选文件时就有的本地地址（blob:），不用等上传完；地址什么时候释放还是 attachmentDrafts 管

const known = (d: number) => (Number.isFinite(d) && d > 0 ? d : 0)

/**
 * 视频草稿的封面：静音的 <video> 只拿开头一点数据，画出第一帧（#t=0.1 让 iPhone 也画出来），中间一个小播放键。
 * showTime 时右下角写时长；onDuration 把时长告诉外面（电脑上的卡片写在大小后面）
 */
export function DraftVideoThumb({ url, showTime, onDuration }: {
  url: string
  showTime?: boolean
  onDuration?: (seconds: number) => void
}) {
  const [duration, setDuration] = useState(0)
  const got = (seconds: number) => {
    setDuration(seconds)
    onDuration?.(seconds)
  }
  return (
    <span className="draft-video">
      <video
        src={`${url}#t=0.1`}
        muted
        playsInline
        preload="metadata"
        tabIndex={-1}
        aria-hidden="true"
        onLoadedMetadata={(e) => {
          fixInfiniteDuration(e.currentTarget)
          got(known(e.currentTarget.duration))
        }}
        onDurationChange={(e) => got(known(e.currentTarget.duration))}
      />
      <span className="draft-video-play" aria-hidden="true">
        <PlayIcon />
      </span>
      {showTime && duration > 0 && <span className="draft-video-time" aria-hidden="true">{formatClock(duration * 1000)}</span>}
    </span>
  )
}

/**
 * 发之前看一遍视频：整屏黑底（和看大图一样），用浏览器自带的播放条，打开就开始播（是用户点的，可以带声音）。
 * 原生 <dialog>：Esc、安卓返回键、右上角 ×、点视频外面都能关
 */
export function DraftVideoPreview({ name, url, onClose, onEdit }: {
  name: string
  url: string
  onClose: () => void
  /** 给了就在关闭左边多一个「剪辑」（关掉预览、打开 chat/VideoEditor.tsx） */
  onEdit?: () => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  // 和看大图一样不在清理时 close()：组件卸载时 <dialog> 从页面移除，自然就退出了
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal?.()
  }, [])
  // 挂到 <body> 下面：画在输入框里会吃到输入框的样式（上传中的小方块把里面的 video 调成半透明，后面的聊天室就透出来了）
  return createPortal(
    <dialog
      ref={ref}
      className="viewer draft-video-viewer"
      aria-label={t('chat.video', { name })}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      // 弹窗画在输入框里面：按键、点击不往外传，免得输入框那边当成自己的
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('draft-video-stage')) onClose()
      }}
    >
      <div className="viewer-bar">
        <span className="viewer-name">{name}</span>
        {onEdit && (
          <button type="button" className="preview-tool is-labelled" aria-label={t('chat.editVideo', { name })}
            title={t('chat.editVideo', { name })} onClick={onEdit}>
            <ScissorsIcon />
            <span>{t('videoEditor.short')}</span>
          </button>
        )}
        <button type="button" className="icon-button" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}
          autoFocus>
          <CloseIcon />
        </button>
      </div>
      <div className="draft-video-stage">
        <video className="draft-video-full" src={url} controls autoPlay playsInline preload="metadata"
          aria-label={t('chat.video', { name })} onLoadedMetadata={(e) => fixInfiniteDuration(e.currentTarget)} />
      </div>
    </dialog>,
    document.body,
  )
}
