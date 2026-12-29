import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { newFileName } from './newFile'
import { NewFileDialog } from './NewFileDialog'

const h = { hidden: true }
beforeEach(() => i18n.changeLanguage('zh'))
afterEach(() => vi.unstubAllGlobals())

function show(onCreate: (file: File) => Promise<unknown>) {
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NewFileDialog kind="xlsx" hint="会马上发到「门店」" submitLabel="新建并发送" onCreate={onCreate} onClose={onClose} />
    </QueryClientProvider>,
  )
  return { onClose, name: screen.getByLabelText<HTMLInputElement>('文件名'), create: screen.getByRole('button', { name: '新建并发送', ...h }) }
}

it('turns what was typed into a file name the server accepts', () => {
  expect(newFileName(' 补货 12/29 ', 'xlsx')).toBe('补货 12-29.xlsx')
  expect(newFileName('周报.DOCX', 'docx')).toBe('周报.docx')
  expect(newFileName('v1.2', 'pptx')).toBe('v1.2.pptx')
})

it('suggests a name, hands over a blank file under that name, then closes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('blank')))
  const onCreate = vi.fn(async () => undefined)
  const { onClose, name, create } = show(onCreate)
  expect(name.value).toMatch(/^表格 \d+月\d+日$/)
  fireEvent.change(name, { target: { value: '  ' } })
  expect(create).toBeDisabled()
  fireEvent.change(name, { target: { value: '补货' } })
  fireEvent.click(create)
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  const [file] = onCreate.mock.calls[0] as unknown as [File]
  expect([file.name, file.type]).toEqual(['补货.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
  expect(file.size).toBe(5)
})

it('stays open with what was typed when it could not be created', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new TypeError('offline')
  }))
  const onCreate = vi.fn()
  const { onClose, name, create } = show(onCreate)
  fireEvent.change(name, { target: { value: '补货' } })
  fireEvent.click(create)
  expect(await screen.findByRole('alert', h)).toBeInTheDocument()
  expect(name).toHaveValue('补货')
  expect(onCreate).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})
