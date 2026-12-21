import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../api/types'
import { AttachmentList } from './Attachments'
import { isAudioFile } from './imageGallery'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const song = (id: string, fileName: string): Attachment => ({
  id, fileName, mimeType: 'audio/mpeg', size: 3_400_000, width: null, height: null, image: false, thumbnail: false,
})

/** 记下页面里建的 Audio，好假装它放完 */
function fakeAudio() {
  const made: HTMLAudioElement[] = []
  const Real = window.Audio
  vi.stubGlobal('Audio', function (src?: string) {
    const el = new Real(src)
    Object.defineProperty(el, 'duration', { value: 118 })
    made.push(el)
    return el
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['abc']))))
  URL.createObjectURL = vi.fn(() => 'blob:song')
  URL.revokeObjectURL = vi.fn()
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event('play'))
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  return { made, play }
}

describe('audio files in a message', () => {
  it('isAudioFile: audio sent as a file, not voice messages or pictures', () => {
    expect(isAudioFile(song('a', 'a.mp3'))).toBe(true)
    expect(isAudioFile({ ...song('v', 'voice.webm'), mimeType: 'audio/webm', durationMs: 3000 })).toBe(false)
    expect(isAudioFile({ ...song('p', 'x.pdf'), mimeType: 'application/pdf' })).toBe(false)
  })

  it('plays in the card, keeps the download link, and moves on to the next song', async () => {
    const { made, play } = fakeAudio()
    render(<AttachmentList attachments={[song('s1', 'HickoryDickoryDock.mp3'), song('s2', 'HumptyDumpty.mp3')]} />)
    expect(screen.getByRole('link', { name: 'Download HickoryDickoryDock.mp3' })).toHaveAttribute('href', '/api/files/s1?download=true')

    fireEvent.click(screen.getByRole('button', { name: 'Play HickoryDickoryDock.mp3' }))
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    // 按记下的类型包一层再放
    const blob = (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls[0][0] as Blob
    expect(blob.type).toBe('audio/mpeg')
    act(() => made[0].dispatchEvent(new Event('loadedmetadata')))
    expect(screen.getByRole('slider', { name: 'Playback position' })).toHaveAttribute('aria-valuemax', '118')
    expect(screen.getByRole('button', { name: 'Pause HickoryDickoryDock.mp3' })).toBeInTheDocument()

    // 第一首放完：第二首自己开始放
    act(() => made[0].dispatchEvent(new Event('ended')))
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    expect(made[1]).toBeDefined()
    expect(screen.getByRole('button', { name: 'Pause HumptyDumpty.mp3' })).toBeInTheDocument()
  })
})
