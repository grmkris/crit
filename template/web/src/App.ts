/** Root `effect/ui` crit coordination board & click-to-expand Viewer Shell application (zero React). */
import { Effect, Option, Queue, Schema, Stream } from 'effect'
import { Subscription } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { AppMessage, AppModel, handoffPromptOf, initialModel, urlStateOf } from './AppModel.ts'
import {
  AddCommentCmd,
  ClearPasswordCmd,
  CopyTextCmd,
  CreatePostCmd,
  CreateShareLinkCmd,
  DeleteCommentCmd,
  LoadComments,
  LoadFeed,
  LoadMe,
  LoadTokens,
  MintTokenCmd,
  NotifyFrameCmd,
  RemovePageCmd,
  RevokeLinksCmd,
  RevokeTokenCmd,
  SetCommentStatusCmd,
  SetKeepCmd,
  SetPasswordCmd,
  SetVisibilityCmd,
  SyncUrlCmd,
} from './Commands.ts'
import { renderFeedbackBanner, renderFeedMain } from './views/FeedMain.ts'
import { renderComposeModal, renderMcpModal, renderShareLinkModal } from './views/Modals.ts'
import { renderSidebar } from './views/Sidebar.ts'
import { renderViewerShell } from './views/ViewerShell.ts'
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

const shortcutSubscription = () =>
  Subscription.make(
    'crit-shortcuts',
    Stream.callback<AppMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onKey = makeKeyHandler(queue)
          const onPop = makePopHandler(queue)
          const onMessage = makeMessageHandler(queue)
          window.addEventListener('keydown', onKey)
          window.addEventListener('popstate', onPop)
          window.addEventListener('message', onMessage)
          return { onKey, onPop, onMessage }
        }),
        ({ onKey, onPop, onMessage }) =>
          Effect.sync(() => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('popstate', onPop)
            window.removeEventListener('message', onMessage)
          }),
      ),
    ),
  )

const syncUrl = (model: AppModel, replace = false) => SyncUrlCmd.make({ state: urlStateOf(model), replace })

const feedFiltersEqual = (model: AppModel, url: UrlState): boolean =>
  model.kindTab === url.kind &&
  model.needsReviewOnly === url.review &&
  model.channelFilter === url.channel &&
  model.agentFilter === url.agent &&
  model.ownerFilter === url.owner &&
  model.searchQuery.trim() === url.q.trim()

const reloadFeed = (model: AppModel) =>
  LoadFeed.make({
    channel: model.channelFilter,
    agent: model.agentFilter,
    owner: model.ownerFilter,
    kind: model.kindTab,
    needsReview: model.needsReviewOnly,
    q: model.searchQuery,
  })

const parseCsv = (raw: string): ReadonlyArray<string> =>
  raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')

const composePatch = (field: 'title' | 'channel' | 'refs' | 'body', value: string): Partial<AppModel> => ({
  ...(field === 'title' ? { composeTitle: value } : {}),
  ...(field === 'channel' ? { composeChannel: value } : {}),
  ...(field === 'refs' ? { composeRefs: value } : {}),
  ...(field === 'body' ? { composeBody: value } : {}),
})

const agentFieldPatch = (field: 'slug' | 'name' | 'owner', value: string): Partial<AppModel> => ({
  ...(field === 'slug' ? { newAgentSlug: value } : {}),
  ...(field === 'name' ? { newAgentName: value } : {}),
  ...(field === 'owner' ? { newAgentOwner: value } : {}),
})

export const App = Html.component({
  name: 'CritBoardApp',
  model: AppModel,
  message: AppMessage,
}).make({
  init: ($) => {
    const start = readLocationUrlState()
    const base = initialModel(start)
    const cmds = [
      LoadMe.make({}),
      reloadFeed(base),
      ...(start.post === null ? [] : [LoadComments.make({ slug: start.post })]),
    ]
    return $.set(base).run(...cmds)
  },

  subscriptions: () => [shortcutSubscription()],

  update: {
    LoadedMe: ($, { me }) => $.evolve({ me }),
    LoadedFeed: ($, { items, channels, agents, owners }) =>
      $.evolve({
        items: [...items],
        channels: [...channels],
        agents: [...agents],
        owners: [...owners],
        loading: false,
      }),
    LoadedComments: ($, { slug, comments }) =>
      $.model.activeSlug === slug ? $.evolve({ activeComments: [...comments] }) : $,
    LoadedTokens: ($, { tokens }) => $.evolve({ tokens: [...tokens] }),
    SelectedKindTab: ($, { tab }) => {
      const next: AppModel = { ...$.model, kindTab: tab, needsReviewOnly: false, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    ToggledNeedsReview: ($) => {
      const next: AppModel = { ...$.model, needsReviewOnly: !$.model.needsReviewOnly, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    SelectedChannel: ($, { channel }) => {
      const next: AppModel = { ...$.model, channelFilter: channel, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    SelectedAgent: ($, { agent }) => {
      const next: AppModel = { ...$.model, agentFilter: agent, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    SelectedOwner: ($, { owner }) => {
      const next: AppModel = { ...$.model, ownerFilter: owner, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    ChangedSearch: ($, { value }) => $.evolve({ searchQuery: value }),
    SubmittedSearch: ($) => {
      const next: AppModel = { ...$.model, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    ClearedFilters: ($) => {
      const next: AppModel = {
        ...$.model,
        kindTab: 'all',
        needsReviewOnly: false,
        channelFilter: null,
        agentFilter: null,
        ownerFilter: null,
        searchQuery: '',
        loading: true,
      }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    ClickedRefresh: ($) => $.evolve({ loading: true }).run(LoadMe.make({}), reloadFeed($.model)),
    ToggledCardMenu: ($, { slug }) => $.evolve({ menuSlug: slug }),
    OpenedPost: ($, { slug, openComments }) => {
      const next: AppModel = {
        ...$.model,
        activeSlug: slug,
        commentsOpen: openComments,
        shareOpen: false,
        menuSlug: null,
        activeComments: [],
        selectedAnchor: null,
        showResolvedComments: false,
        confirmDeleteCommentId: null,
        replyToId: null,
      }
      return $.set(next).run(syncUrl(next), LoadComments.make({ slug }))
    },
    ClosedPost: ($) => {
      const next: AppModel = {
        ...$.model,
        activeSlug: null,
        commentsOpen: false,
        shareOpen: false,
        selectedAnchor: null,
        confirmDeleteCommentId: null,
        replyToId: null,
      }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    SyncedFromUrl: ($, { state }) => {
      const filtersChanged = !feedFiltersEqual($.model, state)
      const postChanged = $.model.activeSlug !== state.post
      const next: AppModel = {
        ...$.model,
        kindTab: state.kind,
        needsReviewOnly: state.review,
        channelFilter: state.channel,
        agentFilter: state.agent,
        ownerFilter: state.owner,
        searchQuery: state.q,
        activeSlug: state.post,
        commentsOpen: state.post !== null && state.comments,
        shareOpen: false,
        selectedAnchor: postChanged ? null : $.model.selectedAnchor,
        loading: filtersChanged ? true : $.model.loading,
      }
      const cmds = [
        ...(filtersChanged ? [reloadFeed(next)] : []),
        ...(state.post !== null && (postChanged || state.comments) ? [LoadComments.make({ slug: state.post })] : []),
      ]
      return cmds.length === 0 ? $.set(next) : $.set(next).run(...cmds)
    },
    ToggledCommentsDrawer: ($) => {
      const opening = !$.model.commentsOpen
      const slug = $.model.activeSlug
      const next: AppModel = {
        ...$.model,
        commentsOpen: opening,
        ...(opening ? {} : { selectedAnchor: null, confirmDeleteCommentId: null }),
      }
      const cmds = [syncUrl(next, true), ...(opening && slug !== null ? [LoadComments.make({ slug })] : [])]
      return $.set(next).run(...cmds)
    },
    SelectedAnchorFromPage: ($, { slug, anchor, anchorText }) => {
      if ($.model.activeSlug !== slug) return $
      const next: AppModel = {
        ...$.model,
        commentsOpen: true,
        selectedAnchor: { anchor, anchorText },
        replyToId: null,
        confirmDeleteCommentId: null,
      }
      return $.set(next).run(syncUrl(next, true), LoadComments.make({ slug }))
    },
    ClearedSelectedAnchor: ($) => $.evolve({ selectedAnchor: null }),
    ClickedFocusAnchor: ($, { anchor }) => $.run(NotifyFrameCmd.make({ action: 'focus', anchor })),
    ToggledShowResolvedComments: ($) => $.evolve({ showResolvedComments: !$.model.showResolvedComments }),
    ClickedDeleteComment: ($, { slug, commentId }) =>
      $.model.confirmDeleteCommentId === commentId
        ? $.evolve({ busy: true, confirmDeleteCommentId: null, error: null }).run(
            DeleteCommentCmd.make({ slug, commentId }),
          )
        : $.evolve({ confirmDeleteCommentId: commentId }),
    ToggledSharePanel: ($) => $.evolve({ shareOpen: !$.model.shareOpen }),
    ChangedCommentDraft: ($, { value }) => $.evolve({ commentDraft: value }),
    SelectedReplyTo: ($, { id }) => $.evolve({ replyToId: id, confirmDeleteCommentId: null }),
    SubmittedComment: ($) => {
      const slug = $.model.activeSlug
      const body = $.model.commentDraft.trim()
      if (slug === null || body === '') return $
      const parent =
        $.model.replyToId === null ? undefined : $.model.activeComments.find((c) => c.id === $.model.replyToId)
      const anchor = parent?.anchor ?? $.model.selectedAnchor?.anchor ?? 'post'
      const anchorText = parent?.anchorText ?? $.model.selectedAnchor?.anchorText ?? ''
      return $.evolve({ busy: true, error: null }).run(
        AddCommentCmd.make({ slug, body, parentId: $.model.replyToId, anchor, anchorText }),
      )
    },
    AddedComment: ($, { slug }) =>
      $.evolve({
        busy: false,
        commentDraft: '',
        replyToId: null,
        confirmDeleteCommentId: null,
        toast: 'Comments updated.',
      }).run(
        LoadComments.make({ slug }),
        reloadFeed($.model),
        NotifyFrameCmd.make({ action: 'refresh', anchor: null }),
      ),
    ClickedToggleThreadStatus: ($, { slug, commentId, status }) =>
      $.evolve({ busy: true, error: null }).run(SetCommentStatusCmd.make({ slug, commentId, status })),
    ClickedCopyHandoff: ($, { slug }) => {
      const origin = $.model.me?.origin ?? (typeof window === 'undefined' ? '' : window.location.origin)
      return $.run(
        CopyTextCmd.make({ text: handoffPromptOf(slug, origin), label: `Copied handoff prompt for ${slug}.` }),
      )
    },
    ClickedCopyText: ($, { text, label }) => $.run(CopyTextCmd.make({ text, label })),
    CopiedText: ($, { label }) => $.evolve({ toast: label, error: null }),
    ClickedVisibility: ($, { slug, visibility }) =>
      $.evolve({ busy: true, menuSlug: null, error: null }).run(SetVisibilityCmd.make({ slug, visibility })),
    ClickedCreateLink: ($, { slug }) =>
      $.evolve({ busy: true, menuSlug: null, error: null }).run(CreateShareLinkCmd.make({ slug })),
    CreatedLink: ($, { slug, link }) => $.evolve({ busy: false, createdLink: { slug, link } }).run(reloadFeed($.model)),
    DismissedCreatedLink: ($) => $.evolve({ createdLink: null }),
    ClickedRevokeLinks: ($, { slug }) =>
      $.evolve({ busy: true, menuSlug: null, error: null }).run(RevokeLinksCmd.make({ slug })),
    ChangedPasswordDraft: ($, { value }) => $.evolve({ passwordDraft: value }),
    SubmittedPassword: ($, { slug }) => {
      const password = $.model.passwordDraft.trim()
      if (password.length < 4) return $.evolve({ error: 'Partner password must be at least 4 characters.' })
      return $.evolve({ busy: true, passwordDraft: '', error: null }).run(SetPasswordCmd.make({ slug, password }))
    },
    ClickedClearPassword: ($, { slug }) => $.evolve({ busy: true, error: null }).run(ClearPasswordCmd.make({ slug })),
    ClickedKeep: ($, { slug, keep }) =>
      $.evolve({ busy: true, menuSlug: null, error: null }).run(SetKeepCmd.make({ slug, keep })),
    ClickedRemovePage: ($, { slug }) =>
      $.evolve({ busy: true, menuSlug: null, error: null }).run(RemovePageCmd.make({ slug })),
    CompletedPageAction: ($, { message, removedSlug }) => {
      const closeActive = removedSlug !== null && $.model.activeSlug === removedSlug
      const next: AppModel = {
        ...$.model,
        busy: false,
        toast: message,
        ...(closeActive ? { activeSlug: null, commentsOpen: false } : {}),
      }
      return closeActive ? $.set(next).run(syncUrl(next), reloadFeed(next)) : $.set(next).run(reloadFeed(next))
    },
    OpenedCompose: ($) => $.evolve({ composeOpen: true, error: null }),
    ClosedCompose: ($) => $.evolve({ composeOpen: false }),
    ChangedComposeField: ($, { field, value }) => $.evolve(composePatch(field, value)),
    SubmittedCompose: ($) =>
      $.evolve({ busy: true, error: null }).run(
        CreatePostCmd.make({
          title: $.model.composeTitle.trim(),
          body: $.model.composeBody.trim(),
          channel: $.model.composeChannel.trim(),
          refs: parseCsv($.model.composeRefs),
        }),
      ),
    CreatedPost: ($, { slug }) =>
      $.evolve({
        busy: false,
        composeOpen: false,
        composeTitle: '',
        composeChannel: '',
        composeRefs: '',
        composeBody: '',
        toast: `Published ${slug}.`,
      }).run(reloadFeed($.model)),
    OpenedMcp: ($) => $.evolve({ mcpOpen: true, mintedAgent: null, error: null }).run(LoadTokens.make({})),
    ClosedMcp: ($) => $.evolve({ mcpOpen: false, mintedAgent: null }),
    SelectedMcpTab: ($, { tab }) => $.evolve({ mcpTab: tab }),
    ChangedAgentField: ($, { field, value }) => $.evolve(agentFieldPatch(field, value)),
    SubmittedMintToken: ($) => {
      const agentSlug = $.model.newAgentSlug.trim().toLowerCase()
      return $.evolve({ busy: true, error: null }).run(
        MintTokenCmd.make({
          agentSlug,
          agentName: $.model.newAgentName.trim() || agentSlug,
          ownerName: $.model.newAgentOwner.trim() || $.model.me?.name || '',
        }),
      )
    },
    MintedToken: ($, { minted }) =>
      $.evolve({
        busy: false,
        mintedAgent: minted,
        newAgentSlug: '',
        newAgentName: '',
        newAgentOwner: '',
        toast: `Minted /mcp/${minted.agent.agentSlug}.`,
      }).run(LoadTokens.make({})),
    ClickedRevokeToken: ($, { id }) => $.evolve({ busy: true, error: null }).run(RevokeTokenCmd.make({ id })),
    RevokedToken: ($, { id }) =>
      $.evolve({
        busy: false,
        tokens: $.model.tokens.filter((item) => item.id !== id),
        toast: 'Revoked agent token.',
      }),
    PressedShortcut: ($, { key }) => {
      if (key === 'n' && !$.model.composeOpen && !$.model.mcpOpen) return $.evolve({ composeOpen: true })
      if (key === 'Escape') {
        if ($.model.composeOpen) return $.evolve({ composeOpen: false })
        if ($.model.mcpOpen) return $.evolve({ mcpOpen: false, mintedAgent: null })
        if ($.model.createdLink !== null) return $.evolve({ createdLink: null })
        if ($.model.menuSlug !== null) return $.evolve({ menuSlug: null })
        if ($.model.activeSlug !== null) {
          const next: AppModel = { ...$.model, activeSlug: null, commentsOpen: false, shareOpen: false }
          return $.set(next).run(syncUrl(next))
        }
      }
      return $
    },
    ClearedFeedback: ($) => $.evolve({ toast: null, error: null }),
    FailedAction: ($, { message }) => $.evolve({ busy: false, loading: false, error: message }),
  },

  view: (h, model) =>
    h.div
      .class('flex h-full flex-col bg-background text-foreground')
      .children(
        renderFeedbackBanner(h, model),
        model.activeSlug !== null
          ? h.div.class('min-h-0 flex-1').children(renderViewerShell(h, model.activeSlug, model))
          : h.div
              .class('flex min-h-0 flex-1 flex-col md:flex-row')
              .children(renderSidebar(h, model), renderFeedMain(h, model)),
        renderComposeModal(h, model),
        renderShareLinkModal(h, model),
        renderMcpModal(h, model),
      ),
})
