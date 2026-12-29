import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWarmOffice, useWarmOfficeLater } from './warmOffice'

const frame = () => document.querySelector<HTMLIFrameElement>('iframe[aria-hidden]')
const warmed = (value: boolean) =>
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'office:warmed', value }, source: frame()!.contentWindow }))

describe('downloading the editor ahead of time', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('fetches the kind of the opened file, tries again if some files were missed, then not again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://office.k.example' }), { headers: { 'Content-Type': 'application/json' } })))
    const open = (name: string) => renderHook(() => useWarmOffice(name, false, true))
    open('a.zip')
    expect(frame()).toBeNull()
    open('补货.xlsx')
    await waitFor(() => expect(frame()?.src).toMatch(/^https:\/\/office\.k\.example\/.*preload\.html\?v=\d+#kinds=cell&/))
    warmed(false)
    await waitFor(() => expect(frame()).toBeNull())
    open('另一个.xlsx')
    await waitFor(() => expect(frame()).not.toBeNull())
    warmed(true)
    await waitFor(() => expect(frame()).toBeNull())
    open('第三个.xlsx')
    await new Promise((done) => setTimeout(done, 20))
    expect(frame()).toBeNull()
  })

  it('does not download in the background when it did so recently', () => {
    vi.useFakeTimers()
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)
    localStorage.setItem('chat:office-warm', String(Date.now()))
    renderHook(() => useWarmOfficeLater(true))
    vi.advanceTimersByTime(60_000)
    expect(fetched).not.toHaveBeenCalled()
  })
})
