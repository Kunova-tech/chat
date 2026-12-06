import '@fontsource-variable/dm-sans'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
// 尽早接住浏览器的「可以安装」事件，见 desktop/install.ts
import './desktop/install'
import './i18n'
import './lib/theme'
import './styles/tokens.css'
import './styles/base.css'
import './styles/controls.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, retry: 1 } },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
