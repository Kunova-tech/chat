import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { routes } from '../router'

type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown; headers?: Record<string, string> }

/** 用假的后端渲染某个地址。handler 按 URL 返回状态码和 JSON。 */
export function renderAt(path: string, handler: Handler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const { status, body, headers } = handler(url, init)
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers })
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { fetchMock, router, client }
}
