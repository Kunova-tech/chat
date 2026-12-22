import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { activityCountKey, activityListKey, applyActivityCreated, type ActivityFilter, type ActivityItem, type ActivityKind } from './activity'

const item = (kind: ActivityKind, id = 'a1'): ActivityItem => ({
  id, kind, createdAt: '2026-12-22T00:00:00Z', read: false, actor: null, conversation: null, message: null, emoji: null, event: null, team: null,
})
const FILTERS: ActivityFilter[] = ['all', 'unread', 'mentions', 'reactions', 'invites', 'teams']

describe('a new activity item', () => {
  it.each([
    ['mention', 'mentions'],
    ['reaction', 'reactions'],
    ['calendar_invite', 'invites'],
    ['team_added', 'teams'],
    ['reply', null],
  ] as [ActivityKind, ActivityFilter | null][])('%s shows in its own filter', (kind, filter) => {
    const client = new QueryClient()
    for (const f of FILTERS) client.setQueryData(activityListKey(f), { pages: [{ items: [], nextCursor: null }], pageParams: [null] })
    applyActivityCreated(client, item(kind))
    const shown = FILTERS.filter((f) => client.getQueryData<{ pages: { items: unknown[] }[] }>(activityListKey(f))!.pages[0].items.length > 0)
    expect(shown).toEqual(['all', 'unread', ...(filter ? [filter] : [])])
  })

  it('asks the server for the count when a reaction may already be counted, and adds one otherwise', () => {
    const client = new QueryClient()
    client.setQueryData(activityCountKey, { count: 1 })
    const asked = vi.spyOn(client, 'invalidateQueries')
    applyActivityCreated(client, item('reaction'))
    applyActivityCreated(client, item('reaction'))
    expect(client.getQueryData(activityCountKey)).toEqual({ count: 1 })
    expect(asked).toHaveBeenCalledWith({ queryKey: activityCountKey })
    applyActivityCreated(client, item('mention', 'a2'))
    expect(client.getQueryData(activityCountKey)).toEqual({ count: 2 })
  })
})
