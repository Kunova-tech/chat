import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import i18n from './i18n'

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  )
}

describe('App', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows the server as up when the health check passes', async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"UP"}', { status: 200 })))

    renderApp()

    expect(await screen.findByText('服务器正常')).toBeInTheDocument()
  })

  it('shows the server as down when the health check fails', async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })))

    renderApp()

    expect(await screen.findByText('连不上服务器')).toBeInTheDocument()
  })
})
