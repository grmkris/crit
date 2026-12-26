import { describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator, Story } from 'effect/ui/testing'
import { App } from '../web/src/App.ts'
import { AppMessage, handoffPromptOf, relativeTime } from '../web/src/AppModel.ts'
import { LoadOAuthGrantsCmd, RequestEmailCodeCmd, VerifyEmailCodeCmd } from '../web/src/AuthCommands.ts'
import {
  AddCommentCmd,
  ControlReviewModeCmd,
  ControlScrawlCmd,
  CopyTextCmd,
  CreatePostCmd,
  LoadComments,
  LoadFeed,
  LoadMe,
  LoadTokens,
  NotifyFrameCmd,
  ScheduleSearchCmd,
  SyncUrlCmd,
} from '../web/src/Commands.ts'
import { emptyUrlState, formatUrlState, parseUrlState } from '../web/src/UrlState.ts'
import { isPlainClick } from '../web/src/ui/primitives.ts'

const sampleMe = (teamAuth = true) => ({
  email: 'kris@example.com',
  name: 'Kris',
  title: 'Crit Board',
  lead: 'Findings',
  origin: 'https://crit.example.com',
  publicPages: true,
  sharing: true,
  teamAuth,
})

const bootStory = (channels: ReadonlyArray<string> = [], owners: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const story = yield* Story.make(App, {})
    story
      .resolve(LoadMe, AppMessage.LoadedMe({ me: sampleMe(true) }))
      .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: [...channels], agents: [], owners: [...owners] }))
    return story
  })

describe('@effect/ui crit coordination board', () => {
  it('previews a Markdown table and keeps the original draft when returning to Write', () => {
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, {})
      const body = Locator.attr('id', 'crit-compose-body')
      const draft = '| | Work |\n| --- | --- |\n| **A** | One \\| Two |'
      scene
        .resolve(LoadMe, AppMessage.LoadedMe({ me: sampleMe() }))
        .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: [], agents: [], owners: [] }))
        .click('+ Post')
        .type(body, draft)
        .click(HtmlLocator.role('button', { name: 'Preview' }))
        .expect(HtmlLocator.role('columnheader', { name: 'Work' }))
        .toExist()
        .expect(HtmlLocator.role('cell', { name: 'One | Two' }))
        .toExist()
      expect(scene.current.all(HtmlLocator.role('cell'))).toHaveLength(2)
      scene
        .click(HtmlLocator.role('button', { name: 'Write' }))
        .expect(body)
        .toHaveValue(draft)
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('loads profile and feed on init, opens Viewer Shell, and opens MCP/Auth settings modal', () => {
    Effect.gen(function* () {
      const story = yield* Story.make(App, {})
      expect(story.model.loading).toBe(true)
      story.expectExact(
        LoadMe.make({}),
        LoadFeed.make({ channel: null, agent: null, owner: null, needsReview: false, q: '' }),
      )

      story
        .resolve(LoadMe, AppMessage.LoadedMe({ me: sampleMe(true) }))
        .resolve(
          LoadFeed,
          AppMessage.LoadedFeed({ items: [], channels: ['auth'], agents: ['claude'], owners: ['Kris'] }),
        )

      expect(story.model.me?.name).toBe('Kris')
      expect(story.model.loading).toBe(false)
      expect(story.model.channels).toEqual(['auth'])

      story
        .send(AppMessage.OpenedPost({ slug: 'auth-spike', openComments: true }))
        .expectExact(
          SyncUrlCmd.make({
            state: { ...emptyUrlState, post: 'auth-spike', comments: true },
            replace: false,
            title: 'auth-spike · Crit Board',
          }),
          LoadComments.make({ slug: 'auth-spike' }),
        )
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
        .expectExact(LoadTokens.make({}), LoadOAuthGrantsCmd.make({}))
        .resolve(LoadTokens, AppMessage.LoadedTokens({ tokens: [] }))
        .resolve(LoadOAuthGrantsCmd, AppMessage.LoadedGrants({ grants: [] }))
      expect(story.model.mcpOpen).toBe(true)

      story.send(AppMessage.PressedShortcut({ key: 'Escape' }))
      expect(story.model.mcpOpen).toBe(false)
      expect(story.model.activeSlug).toBe('auth-spike')

      story
        .send(AppMessage.PressedShortcut({ key: 'Escape' }))
        .expectExact(SyncUrlCmd.make({ state: emptyUrlState, replace: false, title: 'Crit Board' }))
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
      expect(story.model.activeSlug).toBeNull()
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('transitions to LoginView on 401 and reloads after 6-digit email OTP sign-in', () => {
    Effect.gen(function* () {
      const story = yield* Story.make(App, {})
      story.resolve(LoadMe, AppMessage.RequiredAuth()).resolve(LoadFeed, AppMessage.RequiredAuth())
      expect(story.model.authRequired).toBe(true)
      expect(story.model.loading).toBe(false)

      story
        .send(AppMessage.ChangedLoginField({ field: 'email', value: 'kris@example.com' }))
        .send(AppMessage.SubmittedEmailRequest())
        .expectExact(RequestEmailCodeCmd.make({ email: 'kris@example.com' }))
        .resolve(RequestEmailCodeCmd, AppMessage.SentEmailCode())
      expect(story.model.loginCodeSent).toBe(true)

      story
        .send(AppMessage.ChangedLoginField({ field: 'code', value: '123456' }))
        .send(AppMessage.SubmittedEmailVerify())
        .expectExact(VerifyEmailCodeCmd.make({ email: 'kris@example.com', code: '123456' }))
        .resolve(VerifyEmailCodeCmd, AppMessage.SignedIn())
        .expectExact(
          LoadMe.make({}),
          LoadFeed.make({ channel: null, agent: null, owner: null, needsReview: false, q: '' }),
        )
        .resolve(LoadMe, AppMessage.LoadedMe({ me: sampleMe(true) }))
        .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: [], agents: [], owners: [] }))
      expect(story.model.authRequired).toBe(false)
      expect(story.model.me?.email).toBe('kris@example.com')
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('unifies inline page anchors with the Viewer Shell comments drawer and syncs the iframe', () => {
    Effect.gen(function* () {
      const story = yield* bootStory()

      story
        .send(AppMessage.OpenedPost({ slug: 'review-loop', openComments: false }))
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
        .resolve(LoadComments, AppMessage.LoadedComments({ slug: 'review-loop', comments: [] }))

      expect(story.model.commentsOpen).toBe(false)

      // Clicking a heading, quote, or diagram inside the iframe opens the single drawer pinned to that anchor
      story
        .send(
          AppMessage.SelectedAnchorFromPage({
            slug: 'review-loop',
            anchor: 's1/h2/abc123',
            anchorText: 'Retry schedule',
          }),
        )
        .expectExact(
          SyncUrlCmd.make({
            state: { ...emptyUrlState, post: 'review-loop', comments: true },
            replace: true,
            title: 'review-loop · Crit Board',
          }),
          LoadComments.make({ slug: 'review-loop' }),
        )
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
        .resolve(LoadComments, AppMessage.LoadedComments({ slug: 'review-loop', comments: [] }))

      expect(story.model.commentsOpen).toBe(true)
      expect(story.model.selectedAnchor).toEqual({ anchor: 's1/h2/abc123', anchorText: 'Retry schedule' })

      story
        .send(AppMessage.ChangedCommentDraft({ value: 'Make the third retry 25m.' }))
        .send(AppMessage.SubmittedComment())
        .expectExact(
          AddCommentCmd.make({
            slug: 'review-loop',
            body: 'Make the third retry 25m.',
            parentId: null,
            anchor: 's1/h2/abc123',
            anchorText: 'Retry schedule',
          }),
        )
        .resolve(AddCommentCmd, AppMessage.AddedComment({ slug: 'review-loop' }))
        .expectExact(
          LoadComments.make({ slug: 'review-loop' }),
          LoadFeed.make({ channel: null, agent: null, owner: null, needsReview: false, q: '' }),
          NotifyFrameCmd.make({ action: 'refresh', anchor: null }),
        )
        .resolve(LoadComments, AppMessage.LoadedComments({ slug: 'review-loop', comments: [] }))
        .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: [], agents: [], owners: [] }))
        .resolve(NotifyFrameCmd, AppMessage.ClearedFeedback())

      story
        .send(AppMessage.ClickedFocusAnchor({ anchor: 's1/h2/abc123' }))
        .expectExact(NotifyFrameCmd.make({ action: 'focus', anchor: 's1/h2/abc123' }))
        .resolve(NotifyFrameCmd, AppMessage.ClearedFeedback())
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('syncs feed filters, post view, and browser history bidirectionally with the URL', () => {
    const parsed = parseUrlState('?channel=kris.gg&owner=Kris&review=1&q=globe&comments=1', '/demo/')
    expect(parsed).toEqual({
      post: 'demo',
      comments: true,
      review: true,
      channel: 'kris.gg',
      agent: null,
      owner: 'Kris',
      q: 'globe',
    })
    expect(parseUrlState('?post=demo&comments=1')).toMatchObject({ post: 'demo', comments: true })
    expect(parseUrlState('', '/demo')).toMatchObject({ post: 'demo', comments: false })
    expect(parseUrlState('', '/login/mcp')).toMatchObject({ post: null, comments: false })
    expect(formatUrlState(parsed)).toBe('/demo/?comments=1&review=1&channel=kris.gg&owner=Kris&q=globe')
    expect(formatUrlState({ ...emptyUrlState, post: 'demo' })).toBe('/demo/')
    expect(formatUrlState(emptyUrlState)).toBe('/')

    Effect.gen(function* () {
      const story = yield* bootStory(['kris.gg'], ['Kris'])

      const filtered = { ...emptyUrlState, channel: 'kris.gg' }
      story
        .send(AppMessage.SelectedChannel({ channel: 'kris.gg' }))
        .expectExact(
          SyncUrlCmd.make({ state: filtered, replace: false, title: 'Crit Board' }),
          LoadFeed.make({ channel: 'kris.gg', agent: null, owner: null, needsReview: false, q: '' }),
        )
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
        .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: ['kris.gg'], agents: [], owners: ['Kris'] }))

      story
        .send(AppMessage.OpenedPost({ slug: 'kris-gg-lab', openComments: false }))
        .expectExact(
          SyncUrlCmd.make({
            state: { ...filtered, post: 'kris-gg-lab' },
            replace: false,
            title: 'kris-gg-lab · Crit Board',
          }),
          LoadComments.make({ slug: 'kris-gg-lab' }),
        )
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
        .resolve(LoadComments, AppMessage.LoadedComments({ slug: 'kris-gg-lab', comments: [] }))

      // Browser Back restores the previous filtered feed state
      story
        .send(AppMessage.SyncedFromUrl({ state: { ...emptyUrlState, owner: 'Kris' } }))
        .expectExact(LoadFeed.make({ channel: null, agent: null, owner: 'Kris', needsReview: false, q: '' }))
        .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: ['kris.gg'], agents: [], owners: ['Kris'] }))
      expect(story.model.activeSlug).toBeNull()
      expect(story.model.channelFilter).toBeNull()
      expect(story.model.ownerFilter).toBe('Kris')
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('debounces realtime search and submits post attachments cleanly', () => {
    Effect.gen(function* () {
      const story = yield* bootStory(['ui'], ['Kris'])

      // Typing schedules debounced search; stale debounce triggers are ignored
      story
        .send(AppMessage.ChangedSearch({ value: 'au' }))
        .expectExact(ScheduleSearchCmd.make({ query: 'au' }))
        .keepPending(ScheduleSearchCmd)
        .send(AppMessage.ChangedSearch({ value: 'auth' }))
        .expectExact(ScheduleSearchCmd.make({ query: 'au' }), ScheduleSearchCmd.make({ query: 'auth' }))
        .resolve(ScheduleSearchCmd, AppMessage.DebouncedSearchReady({ query: 'au' }))

      expect(story.model.loading).toBe(false)

      story
        .resolve(ScheduleSearchCmd, AppMessage.DebouncedSearchReady({ query: 'auth' }))
        .expectExact(
          SyncUrlCmd.make({ state: { ...emptyUrlState, q: 'auth' }, replace: true, title: 'Crit Board' }),
          LoadFeed.make({ channel: null, agent: null, owner: null, needsReview: false, q: 'auth' }),
        )
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
        .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: ['ui'], agents: [], owners: ['Kris'] }))

      // Attaching an image in the compose modal submits it alongside the Markdown post
      const shot = {
        path: 'assets/paste-1.png',
        name: 'paste-1.png',
        contentType: 'image/png',
        base64: 'iVBORw0KGgo=',
        size: 8,
      }
      story
        .send(AppMessage.OpenedCompose())
        .send(AppMessage.ChangedComposeField({ field: 'title', value: 'UI screenshot' }))
        .send(AppMessage.AttachedComposeFiles({ files: [shot], body: 'Look:\n![paste-1.png](assets/paste-1.png)' }))
        .send(AppMessage.SubmittedCompose())
        .expectExact(
          CreatePostCmd.make({
            title: 'UI screenshot',
            body: 'Look:\n![paste-1.png](assets/paste-1.png)',
            channel: '',
            refs: [],
            attachments: [shot],
          }),
        )
        .resolve(CreatePostCmd, AppMessage.CreatedPost({ slug: 'ui-screenshot' }))
        .resolve(LoadFeed, AppMessage.LoadedFeed({ items: [], channels: ['ui'], agents: [], owners: ['Kris'] }))
      expect(story.model.composeAttachments).toEqual([])
      expect(story.model.composeOpen).toBe(false)
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('gates Shift-hold scrawl behind explicit Start/Stop review mode and keeps trailing voice draft on Stop', () => {
    Effect.gen(function* () {
      const story = yield* bootStory(['ui'], ['Kris'])

      story
        .send(AppMessage.OpenedPost({ slug: 'ui-review', openComments: false }))
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())
        .resolve(LoadComments, AppMessage.LoadedComments({ slug: 'ui-review', comments: [] }))

      story.send(AppMessage.StartedHoldScrawl()).expectExact()
      expect(story.model.reviewMode).toBe(false)
      expect(story.model.scrawlOpen).toBe(false)

      story
        .send(AppMessage.ClickedToggleReviewMode())
        .expectExact(ControlReviewModeCmd.make({ enabled: true, currentDraft: '' }))
        .resolve(ControlReviewModeCmd, AppMessage.ChangedVoiceState({ listening: true }))
      expect(story.model.reviewMode).toBe(true)
      expect(story.model.voiceListening).toBe(true)

      story
        .send(AppMessage.StartedHoldScrawl())
        .expectExact(ControlScrawlCmd.make({ open: true, holdMode: true, currentDraft: '' }))
        .resolve(ControlScrawlCmd, AppMessage.ClearedFeedback())
      expect(story.model.scrawlOpen).toBe(true)

      story.send(AppMessage.ClosedScrawl())
      expect(story.model.scrawlOpen).toBe(false)

      story.send(AppMessage.ChangedCommentDraft({ value: 'Make the header spacing tighter' }))
      story
        .send(AppMessage.ClickedToggleReviewMode())
        .expectExact(
          ControlReviewModeCmd.make({ enabled: false, currentDraft: 'Make the header spacing tighter' }),
          SyncUrlCmd.make({
            state: { ...emptyUrlState, post: 'ui-review', comments: true },
            replace: true,
            title: 'ui-review · Crit Board',
          }),
        )
        .resolve(ControlReviewModeCmd, AppMessage.ChangedVoiceState({ listening: false }))
        .resolve(SyncUrlCmd, AppMessage.ClearedFeedback())

      expect(story.model.reviewMode).toBe(false)
      expect(story.model.voiceListening).toBe(false)
      expect(story.model.commentsOpen).toBe(true)
      expect(story.model.commentDraft).toBe('Make the header spacing tighter')

      story.send(AppMessage.StartedHoldScrawl()).expectExact()
      expect(story.model.scrawlOpen).toBe(false)

      story
        .send(AppMessage.ClickedToggleReviewMode())
        .resolve(ControlReviewModeCmd, AppMessage.ChangedVoiceState({ listening: true }))
      story
        .send(AppMessage.PressedShortcut({ key: 'Escape' }))
        .expectExact(ControlReviewModeCmd.make({ enabled: false, currentDraft: 'Make the header spacing tighter' }))
        .resolve(ControlReviewModeCmd, AppMessage.ChangedVoiceState({ listening: false }))
      expect(story.model.reviewMode).toBe(false)
      expect(story.model.activeSlug).toBe('ui-review')
    }).pipe(Effect.scoped, Effect.runSync)
  })

  it('formats relative timestamps and agent handoff prompts cleanly', () => {
    const now = Date.parse('2026-12-03T12:00:00.000Z')
    expect(relativeTime('2026-12-03T11:59:30.000Z', now)).toBe('just now')
    expect(relativeTime('2026-12-03T11:48:00.000Z', now)).toBe('12m')
    expect(relativeTime('2026-12-03T09:00:00.000Z', now)).toBe('3h')
    expect(handoffPromptOf('auth-spike', 'https://crit.example.com')).toContain('page_read({ "slug": "auth-spike" })')
  })

  it('intercepts only plain left-clicks so Cmd/Ctrl/Shift/Alt/middle-click opens post links natively in a new tab', () => {
    const base = {
      button: 0,
      x: 0,
      y: 0,
      shift: false,
      ctrl: false,
      alt: false,
      meta: false,
      pointerId: 1,
      pointerType: 'mouse' as const,
    }
    expect(isPlainClick(base)).toBe(true)
    expect(isPlainClick({ ...base, meta: true })).toBe(false)
    expect(isPlainClick({ ...base, ctrl: true })).toBe(false)
    expect(isPlainClick({ ...base, shift: true })).toBe(false)
    expect(isPlainClick({ ...base, alt: true })).toBe(false)
    expect(isPlainClick({ ...base, button: 1 })).toBe(false)
  })
})
