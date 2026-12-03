import { describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { Story } from 'effect/ui/testing'
import { App } from '../web/src/App.ts'
import { AppMessage, handoffPromptOf, relativeTime } from '../web/src/AppModel.ts'
import { CopyTextCmd, LoadComments, LoadFeed, LoadMe, LoadTokens, SyncUrlCmd } from '../web/src/Commands.ts'

describe('effect/ui crit coordination board', () => {
  it('loads profile and feed on init, opens Viewer Shell, and copies agent handoff prompts', () => {
    Effect.gen(function* () {
      const story = yield* Story.make(App, {})
      expect(story.model.loading).toBe(true)
      story.expectExact(
        LoadMe.make({}),
        LoadFeed.make({ channel: null, agent: null, owner: null, kind: 'all', needsReview: false, q: '' }),
      )

      story
        .resolve(
          LoadMe,
          AppMessage.LoadedMe({
            me: {
              email: 'kris@example.com',
              name: 'Kris',
              title: 'Crit Board',
              lead: 'Findings',
              origin: 'https://crit.example.com',
              publicPages: true,
              sharing: true,
              builtinAuth: true,
            },
          }),
        )
        .resolve(
          LoadFeed,
          AppMessage.LoadedFeed({ items: [], channels: ['auth'], agents: ['claude'], owners: ['Kris'] }),
        )

      expect(story.model.me?.name).toBe('Kris')
      expect(story.model.loading).toBe(false)
      expect(story.model.channels).toEqual(['auth'])

      story
        .send(AppMessage.OpenedPost({ slug: 'auth-spike', openComments: true }))
        .expectExact(SyncUrlCmd.make({ slug: 'auth-spike' }), LoadComments.make({ slug: 'auth-spike' }))
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
        .resolve(LoadComments, AppMessage.LoadedComments({ slug: 'auth-spike', comments: [] }))

      expect(story.model.activeSlug).toBe('auth-spike')
      expect(story.model.commentsOpen).toBe(true)

      story
        .send(AppMessage.ClickedCopyHandoff({ slug: 'auth-spike' }))
        .expectExact(
          CopyTextCmd.make({
            text: handoffPromptOf('auth-spike', 'https://crit.example.com'),
            label: 'Copied handoff prompt for auth-spike.',
          }),
        )
        .resolve(CopyTextCmd, AppMessage.CopiedText({ label: 'Copied handoff prompt for auth-spike.' }))
      expect(story.model.toast).toBe('Copied handoff prompt for auth-spike.')

      story
        .send(AppMessage.OpenedMcp())
        .expectExact(LoadTokens.make({}))
        .resolve(LoadTokens, AppMessage.LoadedTokens({ tokens: [] }))
      expect(story.model.mcpOpen).toBe(true)

      story.send(AppMessage.PressedShortcut({ key: 'Escape' }))
      expect(story.model.mcpOpen).toBe(false)
      expect(story.model.activeSlug).toBe('auth-spike')

      story
        .send(AppMessage.PressedShortcut({ key: 'Escape' }))
        .expectExact(SyncUrlCmd.make({ slug: null }))
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
      expect(story.model.activeSlug).toBeNull()
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('formats relative timestamps and agent handoff prompts cleanly', () => {
    const now = Date.parse('2026-12-03T12:00:00.000Z')
    expect(relativeTime('2026-12-03T11:59:30.000Z', now)).toBe('just now')
    expect(relativeTime('2026-12-03T11:48:00.000Z', now)).toBe('12m')
    expect(relativeTime('2026-12-03T09:00:00.000Z', now)).toBe('3h')
    expect(handoffPromptOf('auth-spike', 'https://crit.example.com')).toContain('page_read({ "slug": "auth-spike" })')
  })
})
