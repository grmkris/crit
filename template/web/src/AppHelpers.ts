/** Subscriptions, keyboard shortcuts, iframe bridge, and pure state helpers for the crit `@effect/ui` app. */
import { Subscription } from '@effect/ui'
import { Effect, Option, Queue, Schema, Stream } from 'effect'
import { activeItemOf, AppMessage, type AppModel, urlStateOf } from './AppModel.ts'
import { LoadFeed, SyncUrlCmd } from './Commands.ts'
import { bindComposeFileEvents } from './ComposeFiles.ts'
import { readLocationUrlState, type UrlState } from './UrlState.ts'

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

const tryInputShortcut = (ev: KeyboardEvent, queue: Queue.Enqueue<AppMessage>): boolean => {
  if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
    if (ev.target instanceof HTMLTextAreaElement && ev.target.id === 'crit-comment-input') {
      ev.preventDefault()
      Queue.offerUnsafe(queue, AppMessage.SubmittedComment())
    }
    return true
  }
  if (ev.key === 'Enter' && ev.target instanceof HTMLInputElement && ev.target.id === 'feed-search') {
    ev.preventDefault()
    Queue.offerUnsafe(queue, AppMessage.SubmittedSearch())
    return true
  }
  return false
}

const focusSearchInput = (): void => {
  const input = document.getElementById('feed-search')
  if (input instanceof HTMLInputElement) input.focus()
}

const makeKeyHandler =
  (queue: Queue.Enqueue<AppMessage>) =>
  (ev: KeyboardEvent): void => {
    if (tryInputShortcut(ev, queue)) return
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return
    if (ev.key === 'Escape') {
      Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: 'Escape' }))
      return
    }
    if (isTypingTarget(ev.target)) return
    if (ev.key === '/') {
      ev.preventDefault()
      focusSearchInput()
      Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: '/' }))
    } else if (ev.key === 'n') {
      ev.preventDefault()
      Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: 'n' }))
    }
  }

const makePopHandler = (queue: Queue.Enqueue<AppMessage>) => (): void => {
  Queue.offerUnsafe(queue, AppMessage.SyncedFromUrl({ state: readLocationUrlState() }))
}

const makeMessageHandler =
  (queue: Queue.Enqueue<AppMessage>) =>
  (ev: MessageEvent): void => {
    if (ev.origin !== window.location.origin) return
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
    window.requestAnimationFrame(() => {
      const box = document.getElementById('crit-comment-input')
      if (box instanceof HTMLTextAreaElement) box.focus()
    })
  }

export const shortcutSubscription = () =>
  Subscription.make(
    'crit-shortcuts',
    Stream.callback<AppMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onKey = makeKeyHandler(queue)
          const onPop = makePopHandler(queue)
          const onMessage = makeMessageHandler(queue)
          const unbindFiles = bindComposeFileEvents(queue)
          window.addEventListener('keydown', onKey)
          window.addEventListener('popstate', onPop)
          window.addEventListener('message', onMessage)
          return { onKey, onPop, onMessage, unbindFiles }
        }),
        ({ onKey, onPop, onMessage, unbindFiles }) =>
          Effect.sync(() => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('popstate', onPop)
            window.removeEventListener('message', onMessage)
            unbindFiles()
          }),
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

export const feedFiltersEqual = (model: AppModel, url: UrlState): boolean =>
  model.needsReviewOnly === url.review &&
  model.channelFilter === url.channel &&
  model.agentFilter === url.agent &&
  model.ownerFilter === url.owner &&
  model.searchQuery.trim() === url.q.trim()

export const reloadFeed = (model: AppModel) =>
  LoadFeed.make({
    channel: model.channelFilter,
    agent: model.agentFilter,
    owner: model.ownerFilter,
    needsReview: model.needsReviewOnly,
    q: model.searchQuery,
  })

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
