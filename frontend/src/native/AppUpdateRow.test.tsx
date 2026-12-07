import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge } from './bridge'

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', () => ({
  get native() {
    return shell.current
  },
}))

const { AppUpdateRow } = await import('./AppUpdateRow')

const info = async () => ({ version: '0.2.1', versionCode: 201, platform: 'android' as const, pushProvider: 'fcm' as const, dev: false })

beforeEach(() => {
  shell.current = undefined
})

describe('AppUpdateRow', () => {
  it('is not there outside the Android app', () => {
    const { container } = render(<AppUpdateRow />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the version; tapping checks now and says it is the latest', async () => {
    const checkForUpdate = vi.fn(async () => ({ status: 'latest' as const }))
    shell.current = { getInfo: info, checkForUpdate }
    render(<AppUpdateRow />)
    const button = await screen.findByRole('button', { name: /Check for updates/ })
    expect(button).toHaveTextContent('Version 0.2.1')
    fireEvent.click(button)
    expect(checkForUpdate).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('You have the latest version, 0.2.1'))
  })

  it('a new version is left to the shell’s prompt; a failed check says to try again', async () => {
    const checkForUpdate = vi.fn().mockResolvedValueOnce({ status: 'available' }).mockRejectedValueOnce(new Error('gone'))
    shell.current = { getInfo: info, checkForUpdate }
    render(<AppUpdateRow />)
    const button = await screen.findByRole('button', { name: /Check for updates/ })
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('follow the prompt'))
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Couldn’t check'))
  })

  it('an older app (0.2.0) has no button, only the version and that it checks on its own', async () => {
    shell.current = { getInfo: async () => ({ ...(await info()), version: '0.2.0' }) }
    render(<AppUpdateRow />)
    expect(await screen.findByText(/checks for updates when it opens/)).toHaveTextContent('Version 0.2.0')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
