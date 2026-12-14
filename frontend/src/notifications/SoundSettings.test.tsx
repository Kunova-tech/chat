import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationSettings } from '../api/types'

const shell = vi.hoisted(() => ({
  isNativeApp: false,
  native: undefined as undefined | { openNotificationSettings?: () => Promise<void> },
  info: null as null | { quietSounds?: boolean },
}))
vi.mock('../native/bridge', () => ({
  get isNativeApp() {
    return shell.isNativeApp
  },
  get native() {
    return shell.native
  },
}))
vi.mock('../native/nativeInfo', () => ({ useNativeInfo: () => shell.info }))
vi.mock('../desktop/bridge', () => ({ desktop: undefined }))
const put = vi.fn(async (_url: string, body: unknown) => body)
vi.mock('../api/client', () => ({ api: vi.fn(), put: (url: string, body: unknown) => put(url, body) }))
const preview = vi.hoisted(() => ({ play: vi.fn(), stop: vi.fn() }))
vi.mock('./sounds', async (original) => ({
  ...(await original<typeof import('./sounds')>()),
  playPreview: preview.play,
  stopPreview: preview.stop,
}))

const { SoundSettings } = await import('./SoundSettings')

const saved: NotificationSettings = {
  quietEnabled: true,
  quietFrom: '22:00',
  quietTo: '08:00',
  quietDaysEnabled: false,
  quietDays: [6, 7],
  timeZone: 'UTC',
  messageSound: 'chime',
  callSound: 'classic',
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['notifications', 'settings'], saved)
  render(
    <QueryClientProvider client={client}>
      <SoundSettings />
    </QueryClientProvider>,
  )
  return client
}

beforeEach(() => {
  shell.isNativeApp = false
  shell.native = undefined
  shell.info = null
  vi.clearAllMocks()
})

describe('SoundSettings', () => {
  it('picks a message sound and saves it with the quiet hours', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: /^Message sound/ }))
    fireEvent.click(screen.getByRole('option', { name: 'Drop' }))
    await waitFor(() => expect(put).toHaveBeenCalled())
    expect(put.mock.calls[0][1]).toMatchObject({ messageSound: 'drop', callSound: 'classic', quietEnabled: true })
  })

  it('previews the chosen ringtone', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Play Ringtone' }))
    expect(preview.play).toHaveBeenCalledWith('call', 'classic', expect.any(Function))
  })

  it('in the Android app has switches and a way to the system settings', async () => {
    shell.isNativeApp = true
    shell.info = { quietSounds: true }
    const open = vi.fn(async () => undefined)
    shell.native = { openNotificationSettings: open }
    show()
    fireEvent.click(screen.getByRole('switch', { name: /Ringtone/ }))
    await waitFor(() => expect(put).toHaveBeenCalled())
    expect(put.mock.calls[0][1]).toMatchObject({ callSound: 'off' })
    fireEvent.click(screen.getByRole('button', { name: /system settings/ }))
    expect(open).toHaveBeenCalled()
  })

  it('tells people on an old Android app to update', () => {
    shell.isNativeApp = true
    shell.info = {}
    show()
    expect(screen.getAllByText('Update the app for this to work')).toHaveLength(2)
  })
})
