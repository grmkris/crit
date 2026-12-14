/** Subscriptions, keyboard shortcuts, iframe bridge, and pure state helpers for the crit `@effect/ui` app. */
import { Subscription } from '@effect/ui'
import { Effect, Option, Queue, Schema, Stream } from 'effect'
import { activeItemOf, AppMessage, type AppModel, urlStateOf } from './AppModel.ts'
import { ControlReviewModeCmd, LoadComments, LoadFeed, SyncUrlCmd } from './Commands.ts'
import { bindComposeFileEvents } from './ComposeFiles.ts'
import {
  finishScrawlOverlay,
  isScrawlHoldMode,
  isScrawlOpen,
  isShiftDrawEnabled,
  recordPointerPosition,
} from './ScrawlAnnotator.ts'
import { readLocationUrlState, type UrlState } from './UrlState.ts'
import { parseCritQuery } from './ui/richQuery/critRichSchema.ts'

const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

const FrameSelectAnchor = Schema.Struct({
  type: Schema.Literal('crit:select-anchor'),
  slug: Schema.String,
  anchor: Schema.String,
  anchorText: Schema.String,
})
const decodeFrameSelectAnchor = Schema.decodeUnknownOption(FrameSelectAnchor)

const FrameNavigate = Schema.Struct({
  type: Schema.Literal('crit:navigate'),
  slug: Schema.NullOr(Schema.String),
})
const decodeFrameNavigate = Schema.decodeUnknownOption(FrameNavigate)

const ScrawlAutoPostDetail = Schema.Struct({
  base64: Schema.NullOr(Schema.String),
  contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
  anchorText: Schema.String,
  spokenText: Schema.String,
})
const decodeScrawlAutoPost = Schema.decodeUnknownOption(ScrawlAutoPostDetail)

const ScrawlAttachDetail = Schema.Struct({
  base64: Schema.String,
  contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
  anchorText: Schema.String,
})
const decodeScrawlAttach = Schema.decodeUnknownOption(ScrawlAttachDetail)

const TextDetail = Schema.Struct({ value: Schema.String })
const decodeTextDetail = Schema.decodeUnknownOption(TextDetail)

const ErrorDetail = Schema.Struct({ message: Schema.String })
const decodeErrorDetail = Schema.decodeUnknownOption(ErrorDetail)

const VoiceStateDetail = Schema.Struct({ listening: Schema.Boolean })
const decodeVoiceState = Schema.decodeUnknownOption(VoiceStateDetail)

const tryInputShortcut = (ev: KeyboardEvent, queue: Queue.Enqueue<AppMessage>): boolean => {
  if (ev.target instanceof HTMLTextAreaElement && ev.target.id === 'crit-comment-input') {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault()
      Queue.offerUnsafe(queue, AppMessage.SubmittedComment())
      return true
    }
    return false
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') return true
  if (ev.key === 'Enter' && ev.target instanceof HTMLInputElement && ev.target.id === 'feed-search') {
    ev.preventDefault()
    Queue.offerUnsafe(queue, AppMessage.SubmittedSearch())
    return true
  }
  return false
}

const focusInputById = (id: string): void => {
  const el = document.getElementById(id)
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.focus()
}

const canStartShiftScrawl = (target: EventTarget | null): boolean => {
  if (!isShiftDrawEnabled()) return false
  if (isScrawlOpen()) return false
  if (isTypingTarget(target) || isTypingTarget(document.activeElement)) return false
  const frame = document.getElementById('crit-viewer-frame')
  return frame instanceof HTMLIFrameElement && frame.getBoundingClientRect().width > 0
}

const onShiftKeyUp = (ev: KeyboardEvent): void => {
  if (ev.key === 'Shift' && isScrawlHoldMode()) finishScrawlOverlay(false)
}

const onWindowPointerMove = (ev: PointerEvent): void => recordPointerPosition(ev.clientX, ev.clientY)

const onWindowBlur = (): void => {
  if (isScrawlHoldMode()) finishScrawlOverlay(false)
}

const tryGlobalShortcut = (ev: KeyboardEvent, queue: Queue.Enqueue<AppMessage>): void => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return
  if (ev.key === 'Escape') {
    Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: 'Escape' }))
    return
  }
  if (isTypingTarget(ev.target)) return
  if (ev.key === '/') {
    ev.preventDefault()
    focusInputById('feed-search')
    Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: '/' }))
  } else if (ev.key === 'n') {
    ev.preventDefault()
    Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: 'n' }))
  }
}

const makeKeyHandler =
  (queue: Queue.Enqueue<AppMessage>) =>
  (ev: KeyboardEvent): void => {
    if (tryInputShortcut(ev, queue)) return
    if (ev.key === 'Shift' && !ev.repeat && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (canStartShiftScrawl(ev.target)) Queue.offerUnsafe(queue, AppMessage.StartedHoldScrawl())
      return
    }
    tryGlobalShortcut(ev, queue)
  }

const makeMessageHandler =
  (queue: Queue.Enqueue<AppMessage>) =>
  (ev: MessageEvent): void => {
    if (ev.origin !== window.location.origin) return
    const nav = Option.getOrUndefined(decodeFrameNavigate(ev.data))
    if (nav !== undefined) {
      Queue.offerUnsafe(
        queue,
        nav.slug === null ? AppMessage.ClosedPost() : AppMessage.OpenedPost({ slug: nav.slug, openComments: false }),
      )
      return
    }
    const parsed = Option.getOrUndefined(decodeFrameSelectAnchor(ev.data))
    if (parsed === undefined) return
    Queue.offerUnsafe(
      queue,
      AppMessage.SelectedAnchorFromPage({
        slug: parsed.slug,
        anchor: parsed.anchor,
        anchorText: parsed.anchorText,
      }),
    )
    window.requestAnimationFrame(() => focusInputById('crit-comment-input'))
  }

const bindViewerFrameBridge = (queue: Queue.Enqueue<AppMessage>): (() => void) => {
  let boundWin: Window | null = null
  let boundEl: HTMLIFrameElement | null = null
  const onPointerMove = (ev: PointerEvent): void => {
    if (boundEl === null) return
    const r = boundEl.getBoundingClientRect()
    recordPointerPosition(r.left + ev.clientX, r.top + ev.clientY)
  }
  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Shift' && !ev.repeat && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (!isTypingTarget(ev.target) && canStartShiftScrawl(null)) {
        Queue.offerUnsafe(queue, AppMessage.StartedHoldScrawl())
      }
    }
  }
  const unbind = (): void => {
    if (boundWin === null) return
    try {
      boundWin.removeEventListener('keydown', onKeyDown)
      boundWin.removeEventListener('keyup', onShiftKeyUp)
      boundWin.removeEventListener('pointermove', onPointerMove)
    } catch {
      // Frame navigated away
    }
    boundWin = null
    boundEl = null
  }
  const bind = (): void => {
    const frame = document.getElementById('crit-viewer-frame')
    const win = frame instanceof HTMLIFrameElement ? frame.contentWindow : null
    if (win === boundWin) return
    unbind()
    if (frame instanceof HTMLIFrameElement && win !== null) {
      try {
        win.addEventListener('keydown', onKeyDown)
        win.addEventListener('keyup', onShiftKeyUp)
        win.addEventListener('pointermove', onPointerMove, { passive: true })
        boundWin = win
        boundEl = frame
      } catch {
        // Cross-origin guard
      }
    }
  }
  const onLoad = (ev: Event): void => {
    if (ev.target instanceof HTMLIFrameElement && ev.target.id === 'crit-viewer-frame') bind()
  }
  const observer = new MutationObserver(bind)
  observer.observe(document.body, { childList: true, subtree: true })
  document.addEventListener('load', onLoad, true)
  bind()
  return () => {
    observer.disconnect()
    document.removeEventListener('load', onLoad, true)
    unbind()
  }
}

const bindScrawlVoiceEvents = (queue: Queue.Enqueue<AppMessage>): (() => void) => {
  const onAutoPost = (ev: Event): void => {
    if (!(ev instanceof CustomEvent)) return
    const detail = Option.getOrUndefined(decodeScrawlAutoPost(ev.detail))
    if (detail !== undefined) Queue.offerUnsafe(queue, AppMessage.AutoPostScrawl(detail))
  }
  const onAttach = (ev: Event): void => {
    if (!(ev instanceof CustomEvent)) return
    const detail = Option.getOrUndefined(decodeScrawlAttach(ev.detail))
    if (detail !== undefined) Queue.offerUnsafe(queue, AppMessage.AttachScrawlDraft(detail))
  }
  const onClosed = (): void => {
    Queue.offerUnsafe(queue, AppMessage.ClosedScrawl())
  }
  const onError = (ev: Event): void => {
    if (!(ev instanceof CustomEvent)) return
    const detail = Option.getOrUndefined(decodeErrorDetail(ev.detail))
    if (detail !== undefined) Queue.offerUnsafe(queue, AppMessage.FailedAction({ message: detail.message }))
  }
  const onTranscript = (ev: Event): void => {
    if (!(ev instanceof CustomEvent)) return
    const detail = Option.getOrUndefined(decodeTextDetail(ev.detail))
    if (detail !== undefined) Queue.offerUnsafe(queue, AppMessage.ChangedCommentDraft({ value: detail.value }))
  }
  const onVoiceState = (ev: Event): void => {
    if (!(ev instanceof CustomEvent)) return
    const detail = Option.getOrUndefined(decodeVoiceState(ev.detail))
    if (detail !== undefined) Queue.offerUnsafe(queue, AppMessage.ChangedVoiceState({ listening: detail.listening }))
  }
  window.addEventListener('crit:scrawl-autopost', onAutoPost)
  window.addEventListener('crit:scrawl-attach', onAttach)
  window.addEventListener('crit:scrawl-closed', onClosed)
  window.addEventListener('crit:scrawl-error', onError)
  window.addEventListener('crit:voice-transcript', onTranscript)
  window.addEventListener('crit:voice-state', onVoiceState)
  return () => {
    window.removeEventListener('crit:scrawl-autopost', onAutoPost)
    window.removeEventListener('crit:scrawl-attach', onAttach)
    window.removeEventListener('crit:scrawl-closed', onClosed)
    window.removeEventListener('crit:scrawl-error', onError)
    window.removeEventListener('crit:voice-transcript', onTranscript)
    window.removeEventListener('crit:voice-state', onVoiceState)
  }
}

export const shortcutSubscription = () =>
  Subscription.make(
    'crit-shortcuts',
    Stream.callback<AppMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onKey = makeKeyHandler(queue)
          const onPop = (): void => {
            Queue.offerUnsafe(queue, AppMessage.SyncedFromUrl({ state: readLocationUrlState() }))
          }
          const onMessage = makeMessageHandler(queue)
          const unbindFrame = bindViewerFrameBridge(queue)
          const unbindScrawl = bindScrawlVoiceEvents(queue)
          const unbindFiles = bindComposeFileEvents(queue)
          window.addEventListener('keydown', onKey)
          window.addEventListener('keyup', onShiftKeyUp)
          window.addEventListener('pointermove', onWindowPointerMove, { passive: true })
          window.addEventListener('blur', onWindowBlur)
          window.addEventListener('popstate', onPop)
          window.addEventListener('message', onMessage)
          return () => {
            unbindFrame()
            unbindScrawl()
            unbindFiles()
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('keyup', onShiftKeyUp)
            window.removeEventListener('pointermove', onWindowPointerMove)
            window.removeEventListener('blur', onWindowBlur)
            window.removeEventListener('popstate', onPop)
            window.removeEventListener('message', onMessage)
          }
        }),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
  )

const titleForModel = (model: AppModel): string => {
  const site = model.me?.title ?? 'crit'
  if (model.activeSlug === null) return site
  const item = activeItemOf(model)
  return `${item?.title ?? model.activeSlug} · ${site}`
}

export const syncUrl = (model: AppModel, replace = false) =>
  SyncUrlCmd.make({ state: urlStateOf(model), replace, title: titleForModel(model) })

const feedFiltersEqual = (model: AppModel, url: UrlState): boolean =>
  model.needsReviewOnly === url.review &&
  model.channelFilter === url.channel &&
  model.agentFilter === url.agent &&
  model.ownerFilter === url.owner &&
  model.searchQuery.trim() === url.q.trim()

export const reloadFeed = (model: AppModel) => {
  const parsed = parseCritQuery(model.searchQuery)
  return LoadFeed.make({
    channel: parsed.channel ?? model.channelFilter,
    agent: parsed.agent ?? model.agentFilter,
    owner: parsed.owner ?? model.ownerFilter,
    needsReview: parsed.needsReview || model.needsReviewOnly,
    q: parsed.freeText,
  })
}

export const parseCsv = (raw: string): ReadonlyArray<string> =>
  raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')

export const composePatch = (field: 'title' | 'channel' | 'refs' | 'body', value: string): Partial<AppModel> => ({
  ...(field === 'title' ? { composeTitle: value } : {}),
  ...(field === 'channel' ? { composeChannel: value } : {}),
  ...(field === 'refs' ? { composeRefs: value } : {}),
  ...(field === 'body' ? { composeBody: value } : {}),
})

export const agentFieldPatch = (field: 'slug' | 'name' | 'owner', value: string): Partial<AppModel> => ({
  ...(field === 'slug' ? { newAgentSlug: value } : {}),
  ...(field === 'name' ? { newAgentName: value } : {}),
  ...(field === 'owner' ? { newAgentOwner: value } : {}),
})

export const clearedFiltersModel = (model: AppModel): AppModel => ({
  ...model,
  needsReviewOnly: false,
  channelFilter: null,
  agentFilter: null,
  ownerFilter: null,
  searchQuery: '',
  mobileNavOpen: false,
  loading: true,
})

export const openedPostModel = (model: AppModel, slug: string, openComments: boolean): AppModel => ({
  ...model,
  activeSlug: slug,
  commentsOpen: openComments,
  shareOpen: false,
  reviewMode: false,
  scrawlOpen: false,
  voiceListening: false,
  menuSlug: null,
  activeComments: [],
  selectedAnchor: null,
  showResolvedComments: false,
  confirmDeleteCommentId: null,
  replyToId: null,
})

export const closedPostModel = (model: AppModel): AppModel => ({
  ...model,
  activeSlug: null,
  commentsOpen: false,
  shareOpen: false,
  reviewMode: false,
  scrawlOpen: false,
  voiceListening: false,
  commentAttachment: null,
  selectedAnchor: null,
  confirmDeleteCommentId: null,
  replyToId: null,
})

export const stopReviewCmds = (model: AppModel) =>
  model.reviewMode || model.scrawlOpen || model.voiceListening
    ? [ControlReviewModeCmd.make({ enabled: false, currentDraft: '' })]
    : []

export const stoppedReviewTransition = (model: AppModel) => {
  const commentsOpen = model.commentsOpen || model.commentDraft.trim() !== ''
  const next: AppModel = {
    ...model,
    reviewMode: false,
    scrawlOpen: false,
    voiceListening: false,
    commentsOpen,
  }
  const cmds = [
    ControlReviewModeCmd.make({ enabled: false, currentDraft: model.commentDraft }),
    ...(commentsOpen !== model.commentsOpen ? [syncUrl(next, true)] : []),
  ]
  return { next, cmds }
}

export const escapeOverlayPatch = (model: AppModel): Partial<AppModel> | null => {
  if (model.composeOpen) return { composeOpen: false }
  if (model.mcpOpen) return { mcpOpen: false, mintedAgent: null }
  if (model.mobileNavOpen) return { mobileNavOpen: false }
  if (model.createdLink !== null) return { createdLink: null }
  if (model.menuSlug !== null) return { menuSlug: null }
  return null
}

export const syncedUrlTransition = (model: AppModel, state: UrlState) => {
  const filtersChanged = !feedFiltersEqual(model, state)
  const postChanged = model.activeSlug !== state.post
  const resetReview = postChanged || state.post === null
  const next: AppModel = {
    ...model,
    needsReviewOnly: state.review,
    channelFilter: state.channel,
    agentFilter: state.agent,
    ownerFilter: state.owner,
    searchQuery: state.q,
    activeSlug: state.post,
    commentsOpen: state.post !== null && state.comments,
    shareOpen: false,
    mobileNavOpen: false,
    ...(resetReview ? { reviewMode: false, scrawlOpen: false, voiceListening: false } : {}),
    selectedAnchor: postChanged ? null : model.selectedAnchor,
    loading: filtersChanged ? true : model.loading,
  }
  const cmds = [
    ...(resetReview ? stopReviewCmds(model) : []),
    ...(filtersChanged ? [reloadFeed(next)] : []),
    ...(state.post !== null && (postChanged || state.comments) ? [LoadComments.make({ slug: state.post })] : []),
  ]
  return { next, cmds }
}

export const formatCommentBody = (rawText: string, attachmentUrl: string | null): string =>
  attachmentUrl === null
    ? rawText
    : rawText === ''
      ? `![Annotation](${attachmentUrl})`
      : `${rawText}\n\n![Annotation](${attachmentUrl})`
