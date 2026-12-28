import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../api/types'
import '../i18n'
import { ViewerVideo } from './VideoPlayer'

const clip = (more: Partial<Attachment> = {}): Attachment => ({
  id: 'v', fileName: 'v.mp4', mimeType: 'video/mp4', size: 10, width: 1080, height: 1920, image: false, thumbnail: true,
  videoMs: 34_000, ...more,
})
const video = (c: HTMLElement) => c.querySelector('video')!

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})

describe('what a video in the viewer downloads', () => {
  it('waits with the neighbours until they are on screen', () => {
    const { container, rerender } = render(<ViewerVideo attachment={clip()} current={false} autoPlay={false} />)
    expect(video(container)).toHaveAttribute('preload', 'none')
    rerender(<ViewerVideo attachment={clip()} current autoPlay={false} />)
    expect(video(container)).toHaveAttribute('preload', 'metadata')
  })

  it('starts from the beginning when there is a cover, and shows the length right away', () => {
    const { container } = render(<ViewerVideo attachment={clip()} current autoPlay={false} />)
    expect(video(container)).toHaveAttribute('src', '/api/files/v/play')
    expect(container).toHaveTextContent('0:34')
  })

  it('still draws the first frame itself when there is no cover', () => {
    const { container } = render(<ViewerVideo attachment={clip({ thumbnail: false })} current={false} autoPlay={false} />)
    expect(video(container)).toHaveAttribute('src', '/api/files/v/play#t=0.1')
    expect(video(container)).toHaveAttribute('preload', 'metadata')
  })
})
