import { lazyPage } from '../lib/lazyPage'

// 管理后台和「公司」页只有管理员用，用到时才下载（主包不超过 PWA 预缓存的 2 MiB 上限）；下载不到时提示刷新，不崩整个窗口
export const AdminPage = lazyPage(() => import('../admin/AdminPage').then((m) => m.AdminPage))
export const PlatformPage = lazyPage(() => import('../platform/PlatformPage').then((m) => m.PlatformPage))
// 「工作」也是用到才下载：没有 AIOS 账号的人用不到
export const WorkPage = lazyPage(() => import('../work/WorkPage').then((m) => m.WorkPage))
