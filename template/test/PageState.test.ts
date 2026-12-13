import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { formatStateMarkdown, StateKey, stateRest } from '../src/PageState.ts'

const isKey = Schema.is(StateKey)

describe('page state keys and routes', () => {
  it('accepts clean lowercase keys and refuses traversal or spaces', () => {
    for (const k of ['edits', 'done', 'feedback.section-1', 'draft:v2']) {
      expect({ k, ok: isKey(k) }).toEqual({ k, ok: true })
    }
    for (const k of ['', '../x', 'a/b', 'Upper', 'has space', '-leading']) {
      expect({ k, ok: isKey(k) }).toEqual({ k, ok: false })
    }
  })

  it('extracts state route suffixes cleanly', () => {
    expect(stateRest(undefined)).toBeUndefined()
    expect(stateRest('index.html')).toBeUndefined()
    expect(stateRest('_crit/comments')).toBeUndefined()
    expect(stateRest('_crit/state')).toBe('')
    expect(stateRest('_crit/state/')).toBe('')
    expect(stateRest('_crit/state/edits')).toBe('edits')
  })

  it('renders readable Markdown for agents', () => {
    const empty = formatStateMarkdown('review-page', {})
    expect(empty).toContain('# State: review-page')
    expect(empty).toContain('No saved page state yet.')

    const md = formatStateMarkdown('review-page', {
      edits: {
        value: { intro: { body: 'Updated draft copy' } },
        updatedBy: 'Alex',
        updatedAt: '2026-12-13T09:30:00.000Z',
      },
    })
    expect(md).toContain('## edits')
    expect(md).toContain('Updated by **Alex**')
    expect(md).toContain('Updated draft copy')
  })
})
