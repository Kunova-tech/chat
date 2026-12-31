import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ApiError, api, del, patch, post } from './client'
import { finishSignOut, quietly, signIn, signOut, signOutPending } from './signOut'
import type { Me, Theme } from './types'
import { keepCallsFor, resetCalls, useCallStore } from '../calls/callStore'
import { forgetTextDrafts, keepTextDraftsFor } from '../chat/textDrafts'
import { forgetOutbox, keepOutboxFor } from '../chat/outbox'
import { forgetOfflineEdits, keepOfflineEditsFor } from '../chat/offlineEdits'
import { clearLocalCache, keepLocalCacheFor } from '../chat/localCache'
import { applyWallpaper } from '../lib/wallpaper'
import { forgetAttachmentDrafts, restoreAttachmentDrafts } from '../chat/attachmentDrafts'
import { forgetReplyDrafts, keepReplyDraftsFor } from '../chat/replyDraft'
import { forgetFileQuotes, keepFileQuotesFor } from '../chat/fileQuoteDraft'
import { forgetWorkCards, keepWorkCardsFor } from '../work/workCard'
import { forgetEditDrafts, keepEditDraftsFor } from '../chat/editDraft'

export const meKey = ['me'] as const

/** 等服务器回答「你是谁」最多等这么久；服务器卡住时不要让页面一直转圈 */
const ME_TIMEOUT_MS = 15_000

/**
 * 问「你是谁」连不上（网络断了、502 之类）时隔多久再试，一共再试几次。上线时后端要重启几秒，
 * 新网页正好在这时候刷新的话，第一次会失败；多试几次（加起来十来秒）就等到后端起来了，不用看「连不上服务器」。
 * 测试里改短
 */
export const meRetry = { delays: [1000, 2000, 4000, 4000] }

/** 值得再试的错误：连不上、服务器 5xx。401、403、429 这些是服务器好好回答了的，再试也一样 */
const transient = (e: unknown) =>
  !(e instanceof ApiError) || (e.status === 0 && e.code !== 'timeout') || e.status >= 500

/** 当前用户。没登录时 data 是 null，不算错误；服务器出错或没回答时（再试几次还不行）是 error，页面显示「连不上服务器」 */
/**
 * 知道登录的是谁了（服务器回了「我是谁」、登录成功、本机缓存里存着的）：本机存的草稿、没发出去的消息、本地缓存只给存它的那个人，
 * 是这个人的就放回来（没发的接着发），不是就丢掉。叫几次都行
 */
export function adoptUser(userId: string) {
  keepTextDraftsFor(userId)
  keepReplyDraftsFor(userId)
  keepFileQuotesFor(userId)
  keepWorkCardsFor(userId)
  keepEditDraftsFor(userId)
  void restoreAttachmentDrafts(userId)
  keepOutboxFor(userId)
  keepOfflineEditsFor(userId)
  keepLocalCacheFor(userId)
  keepCallsFor(userId)
}

export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async () => {
      // 点过退出、服务器还没确认（断网）：Cookie 还在，问了会说还登录着。当成没登录，接着退
      if (signOutPending()) {
        void finishSignOut()
        return null
      }
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ME_TIMEOUT_MS) : undefined
      try {
        const me = await api<Me>('/api/me', { signal })
        adoptUser(me.id)
        return me
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        // 等了 15 秒都没回答：服务器卡住了，再等几轮只会让人对着转圈更久，直接显示「连不上服务器」（那一页自己会接着试）
        if (signal?.aborted) throw new ApiError(0, 'timeout')
        throw e
      }
    },
    staleTime: 60_000,
    retry: (count, e) => count < meRetry.delays.length && transient(e),
    retryDelay: (count) => meRetry.delays[Math.min(count, meRetry.delays.length - 1)],
  })
}

export function usePolicyVersion() {
  return useQuery({
    queryKey: ['policy'],
    queryFn: () => api<{ version: string }>('/api/privacy/policy'),
    staleTime: Infinity,
  })
}

export const forgotPassword = (email: string) => post<void>('/api/auth/password/forgot', { email })
export const resetPassword = (token: string, password: string) =>
  post<void>('/api/auth/password/reset', { token, password })

/** 设密码链接是不是还能用；能用时返回收信人的真名，页面用来打招呼。失效是 410 token_invalid */
export const checkSetupLink = (token: string) => post<{ displayName: string }>('/api/auth/password/set/check', { token })

/**
 * 登录、设密码成功后把用户放进缓存，页面马上知道已登录。
 * 登录的不是缓存里那个人（比如上一个人被踢下线、没点退出）：先丢掉上一个人的所有缓存，
 * 不然会先闪一下上一个人的团队和管理后台列表
 */
export function rememberSignedIn(client: QueryClient, me: Me) {
  const before = client.getQueryData<Me | null>(meKey)
  if (before?.id !== me.id) client.removeQueries({ predicate: (q) => q.queryKey[0] !== meKey[0] })
  adoptUser(me.id)
  client.setQueryData(meKey, me)
  void client.invalidateQueries({ queryKey: ['teams'] })
}

export function useLogin() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { email: string; password: string }) => signIn(() => post<Me>('/api/auth/login', input)),
    onSuccess: (me) => rememberSignedIn(client, me),
  })
}

/** 用邮件里的链接设好密码，同时登录 */
export function useSetPasswordWithLink() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { token: string; password: string }) => signIn(() => post<Me>('/api/auth/password/set', input)),
    onSuccess: (me) => rememberSignedIn(client, me),
  })
}

/**
 * 用临时密码登录以后换成自己的密码。成功后服务器不再挡这个会话，重新问一次「你是谁」，
 * mustChangePassword 变成假，RequireAuth 就放行
 */
export function useSetInitialPassword() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (newPassword: string) => post<void>('/api/me/password/initial', { newPassword }),
    onSuccess: () => client.invalidateQueries({ queryKey: meKey }),
  })
}

export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    // 先挂断通话（要还登录着才行）；取消这台设备的通知在 signOut 里
    mutationFn: async () => {
      await quietly(() => useCallStore.getState().hangUp())
      await signOut()
    },
    onSettled: () => {
      resetCalls()
      forgetTextDrafts()
      forgetReplyDrafts()
      forgetFileQuotes()
      forgetWorkCards()
      forgetEditDrafts()
      void forgetAttachmentDrafts()
      forgetOutbox()
      forgetOfflineEdits()
      clearLocalCache()
      client.clear()
      client.setQueryData(meKey, null)
    },
  })
}

export function useUpdateMe() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: Partial<{ locale: 'zh-CN' | 'en'; theme: Theme; wallpaper: string; phone: string }>) =>
      patch<Me>('/api/me', input),
    onSuccess: (me) => client.setQueryData(meKey, me),
  })
}

export function useAcceptPolicy() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (policyVersion: string) => post<void>('/api/me/consents', { policyVersion }),
    onSuccess: () => client.invalidateQueries({ queryKey: meKey }),
  })
}

/** 上传头像照片（浏览器里已经裁好的 512×512 JPEG），返回新的照片地址 */
export function uploadAvatar(blob: Blob) {
  const form = new FormData()
  form.append('file', blob, 'avatar.jpg')
  return api<{ avatarUrl: string }>('/api/me/avatar', { method: 'PUT', body: form })
}

/** 删掉自己的头像照片，变回名字缩写 */
export const deleteAvatar = () => del('/api/me/avatar')

/** 换照片、删照片后马上改缓存里的自己；其他设备和同事靠 me.updated、user.updated 推送 */
function useAvatarMutation<TArg>(fn: (arg: TArg) => Promise<string | null>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (avatarUrl) => client.setQueryData<Me | null>(meKey, (me) => (me ? { ...me, avatarUrl } : me)),
  })
}

export const useUploadAvatar = () => useAvatarMutation(async (blob: Blob) => (await uploadAvatar(blob)).avatarUrl)

/** 上传封面照片（浏览器里已经裁好的 1500×500 JPEG），返回新地址 */
export function uploadCover(blob: Blob) {
  const form = new FormData()
  form.append('file', blob, 'cover.jpg')
  return api<{ coverUrl: string }>('/api/me/cover', { method: 'PUT', body: form })
}

/** 换封面、删封面后马上改缓存里的自己（封面只在自己的个人资料页显示，不推送） */
function useCoverMutation<TArg>(fn: (arg: TArg) => Promise<string | null>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (coverUrl) => {
      client.setQueryData<Me | null>(meKey, (me) => (me ? { ...me, coverUrl } : me))
      // 「同事看到的样子」（自己的资料卡）按 id 查人拿封面，重新拿一次
      void client.invalidateQueries({ queryKey: ['users'] })
    },
  })
}

export const useUploadCover = () => useCoverMutation(async (blob: Blob) => (await uploadCover(blob)).coverUrl)

export const useDeleteCover = () =>
  useCoverMutation(async () => {
    await del('/api/me/cover')
    return null
  })

/** 换、删自己的聊天背景图片：服务器返回改好的自己，背景马上跟着换 */
function useWallpaperMutation<TArg>(fn: (arg: TArg) => Promise<Me>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (me) => {
      client.setQueryData(meKey, me)
      applyWallpaper(me.wallpaper, me.wallpaperUrl)
    },
  })
}

export const useUploadWallpaper = () =>
  useWallpaperMutation((blob: Blob) => {
    const form = new FormData()
    form.append('file', blob, 'wallpaper.jpg')
    return api<Me>('/api/me/wallpaper', { method: 'PUT', body: form })
  })

export const useDeleteWallpaper = () => useWallpaperMutation(() => del<Me>('/api/me/wallpaper'))

export const useDeleteAvatar = () =>
  useAvatarMutation(async () => {
    await deleteAvatar()
    return null
  })
