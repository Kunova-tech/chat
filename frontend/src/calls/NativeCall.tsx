// 安卓 App 0.5.0 起：通话画面交给外壳原生画（ADR-0030，外壳 call/live/）。网页还管进、出通话（callStore 的 join、leave），
// 把入场券、会话名、查好的人交给外壳；外壳点了挂断、要新入场券、房间里来了谁经 nativeCall 事件回来。
// 网页这边只在顶上显示一条「通话中 · 03:12」，点它回到原生画面
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { JoinInfo } from '../api/types'
import { usePeople } from '../api/users'
import { native, type NativeCallPerson } from '../native/bridge'
import { departmentLabel } from '../profile/details'
import { livekitUrlFor, useCallStore } from './callStore'
import { clock, useCallTitle } from './callTitle'
import '../styles/calls.css'

/** 调外壳：失败不管（旧外壳、通话已经关了） */
function quietly(result: Promise<void> | undefined) {
  void Promise.resolve(result).catch(() => undefined)
}

export function NativeCall({ joinInfo }: { joinInfo: JoinInfo }) {
  const { t, i18n } = useTranslation()
  const { callId } = joinInfo
  const title = useCallTitle(joinInfo.conversationId)
  const [ids, setIds] = useState<string[]>([])
  const people = usePeople(ids).data
  const [connectedAt, setConnectedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const lang = i18n.language.startsWith('en') ? 'en' : 'zh'

  const toPeople = (): NativeCallPerson[] =>
    (people ?? []).map((p) => ({
      id: p.id,
      name: p.displayName,
      avatarUrl: p.avatarUrl ?? null,
      dept: departmentLabel(p.department, i18n.language) || null,
    }))
  const latest = useRef({ title, toPeople })
  useEffect(() => {
    latest.current = { title, toPeople }
  })

  // 交给外壳（每个通话一次）；离开时（挂断、通话结束、在别的设备上接了）让外壳断开、关画面
  const firstToken = useRef(joinInfo.token)
  useEffect(() => {
    firstToken.current = joinInfo.token
    quietly(native?.openNativeCall?.({
      callId,
      conversationId: joinInfo.conversationId,
      // 会议和语音一样一开始不开摄像头（和网页 useLiveKitRoom 一样只有 video 才开）
      kind: joinInfo.kind === 'video' ? 'video' : 'voice',
      direct: !!joinInfo.direct,
      url: livekitUrlFor(joinInfo.livekitUrl, location.hostname),
      token: joinInfo.token,
      title: latest.current.title,
      lang,
      people: latest.current.toPeople(),
    }))
    return () => quietly(native?.closeNativeCall?.({ callId }))
    // 只在换了通话时重新交（入场券、会话名、人另外更新）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId])

  // 重新 join 拿到了新入场券（外壳说连不上、入场券过期了）
  useEffect(() => {
    if (joinInfo.token === firstToken.current) return
    firstToken.current = joinInfo.token
    quietly(native?.nativeCallToken?.({ callId, url: livekitUrlFor(joinInfo.livekitUrl, location.hostname), token: joinInfo.token }))
  }, [callId, joinInfo.token, joinInfo.livekitUrl])

  // 查到了人、会话名有了：告诉外壳（名字、头像、部门显示在画面上）
  useEffect(() => {
    if (!people && !title) return
    quietly(native?.updateNativeCall?.({ callId, title, people: latest.current.toPeople() }))
  }, [callId, people, title])

  // 外壳那边的事
  useEffect(() => {
    if (!native) return
    let gone = false
    let handle: { remove(): Promise<void> | void } | undefined
    void Promise.resolve(native.addListener('nativeCall', (event) => {
      if (event.callId !== callId) return
      if (event.action === 'hangUp') void useCallStore.getState().hangUp()
      else if (event.action === 'needToken') void useCallStore.getState().rejoin().catch(() => undefined)
      else if (event.action === 'participants') setIds(event.userIds)
      else if (event.action === 'connected') setConnectedAt((at) => at ?? Date.now())
    })).then((h) => {
      if (gone) void h.remove()
      else handle = h
    })
    return () => {
      gone = true
      void handle?.remove()
    }
  }, [callId])

  useEffect(() => {
    if (connectedAt === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [connectedAt])

  const seconds = connectedAt === null ? 0 : Math.max(0, Math.floor((now - connectedAt) / 1000))
  const status = `${t('calls.inCall')} · ${clock(seconds)}`
  return (
    <section className="call-view is-strip" aria-label={t('calls.inCall')}>
      <button type="button" className="call-strip" title={t('calls.backToCall')} onClick={() => quietly(native?.showNativeCall?.())}>
        <span className="call-strip-dot" aria-hidden="true" />
        {status}
      </button>
    </section>
  )
}
