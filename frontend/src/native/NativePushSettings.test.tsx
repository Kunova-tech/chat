import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativePushState } from './nativePush'

const register = vi.fn<() => Promise<NativePushState | null>>()
vi.mock('./nativePush', () => ({ registerNativePush: () => register() }))
const sendTestPush = vi.fn(async () => ({ sent: 1 }))
vi.mock('../notifications/push', () => ({ sendTestPush: () => sendTestPush() }))

const { NativePushSettings } = await import('./NativePushSettings')

afterEach(() => {
  register.mockReset()
  sendTestPush.mockClear()
})

describe('安卓 App 的通知设置', () => {
  it('登记上了：显示已打开，可以发测试通知', async () => {
    register.mockResolvedValue({ provider: 'hms' })
    render(<NativePushSettings />)
    expect(await screen.findByText(/This device gets notifications/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /test notification/i }))
    expect(sendTestPush).toHaveBeenCalled()
    expect(await screen.findByText(/Sent/)).toBeInTheDocument()
  })

  it('拒绝了通知权限：说明原因，点按钮再问一次', async () => {
    register.mockResolvedValueOnce({ provider: 'none', reason: 'denied' }).mockResolvedValueOnce({ provider: 'fcm' })
    render(<NativePushSettings />)
    expect(await screen.findByText(/You haven’t allowed Chat/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Allow notifications' }))
    expect(await screen.findByText(/This device gets notifications/)).toBeInTheDocument()
    expect(register).toHaveBeenCalledTimes(2)
  })

  it('没有谷歌也没有华为服务：说收不到推送，没有按钮', async () => {
    register.mockResolvedValue({ provider: 'none', reason: 'no-services' })
    render(<NativePushSettings />)
    expect(await screen.findByText(/neither Google nor Huawei/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
