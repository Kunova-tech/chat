import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import '../i18n'

// vitest 没开 globals，Testing Library 不会自动清理，这里手动清
afterEach(() => cleanup())
