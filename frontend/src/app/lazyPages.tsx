import { lazy } from 'react'

// 管理后台和「公司」页只有管理员用，用到时才下载（主包不超过 PWA 预缓存的 2 MiB 上限）
export const AdminPage = lazy(() => import('../admin/AdminPage').then((m) => ({ default: m.AdminPage })))
export const PlatformPage = lazy(() => import('../platform/PlatformPage').then((m) => ({ default: m.PlatformPage })))
