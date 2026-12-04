import { describe, expect, it } from 'vitest'
import { matchConversations } from './matchConversations'

const id = (s: string) => s

describe('matchConversations', () => {
  it('finds names containing the words, ones starting with them first', () => {
    expect(matchConversations(['General', 'IT news', 'kirito'], 'it', id)).toEqual(['IT news', 'kirito'])
  })

  it('gives at most four', () => {
    expect(matchConversations(['A1', 'A2', 'A3', 'A4', 'A5'], 'a', id)).toHaveLength(4)
  })

  it('gives nothing for blank words', () => {
    expect(matchConversations(['General'], '   ', id)).toEqual([])
  })

  it('ignores upper and lower case, also for accented letters and spaces around', () => {
    expect(matchConversations(['Général'], ' GÉN ', id)).toEqual(['Général'])
  })
})
