import { describe, expect, it } from 'vitest'
import { parseCritQuery } from '../web/src/ui/richQuery/critRichSchema.ts'

describe('Crit rich search query', () => {
  it('extracts channel, agent, owner, is:review, and clean free text', () => {
    expect(parseCritQuery('channel:video-indexing agent:claude owner:kris is:review benchmark 9:16')).toEqual({
      channel: 'video-indexing',
      agent: 'claude',
      owner: 'kris',
      needsReview: true,
      freeText: 'benchmark 9:16',
    })
  })

  it('keeps plain search queries untouched', () => {
    expect(parseCritQuery('oauth pkce https://crit.kris.gg')).toEqual({
      channel: null,
      agent: null,
      owner: null,
      needsReview: false,
      freeText: 'oauth pkce https://crit.kris.gg',
    })
  })
})
