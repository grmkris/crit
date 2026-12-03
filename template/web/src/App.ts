/** Root `effect/ui` crit coordination board & click-to-expand Viewer Shell application (zero React). */
import { Effect, Queue, Stream } from 'effect'
import { Subscription } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { AppMessage, AppModel, handoffPromptOf, initialModel } from './AppModel.ts'
import {
  AddCommentCmd,
  ClearPasswordCmd,
  CopyTextCmd,
  CreatePostCmd,
  CreateShareLinkCmd,
  LoadComments,
  LoadFeed,
  LoadMe,
  LoadTokens,
  MintTokenCmd,
  RemovePageCmd,
  RevokeLinksCmd,
  RevokeTokenCmd,
  SetCommentStatusCmd,
  SetKeepCmd,
  SetPasswordCmd,
  SetVisibilityCmd,
  SyncUrlCmd,
} from './Commands.ts'
import { Button, TextInput } from './ui/primitives.ts'
import { renderComposeModal, renderMcpModal, renderShareLinkModal } from './views/Modals.ts'
import { renderPostCard } from './views/PostCard.ts'
import { renderSidebar } from './views/Sidebar.ts'
import { renderViewerShell } from './views/ViewerShell.ts'

const postSlugFromLocation = (): string | null => {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get('post')?.trim() || null
}

const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

const makeKeyHandler =
  (queue: Queue.Enqueue<AppMessage>) =>
  (ev: KeyboardEvent): void => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return
    if (ev.key === 'Escape') {
      Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: 'Escape' }))
      return
    }
    if (isTypingTarget(ev.target)) return
    if (ev.key === '/') {
      ev.preventDefault()
      const input = document.getElementById('feed-search')
      if (input instanceof HTMLInputElement) input.focus()
      Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: '/' }))
    } else if (ev.key === 'n') {
      ev.preventDefault()
      Queue.offerUnsafe(queue, AppMessage.PressedShortcut({ key: 'n' }))
    }
  }

const makePopHandler = (queue: Queue.Enqueue<AppMessage>) => (): void => {
  Queue.offerUnsafe(queue, AppMessage.SyncedPostFromUrl({ slug: postSlugFromLocation() }))
}

const shortcutSubscription = () =>
  Subscription.make(
    'crit-shortcuts',
    Stream.callback<AppMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onKey = makeKeyHandler(queue)
          const onPop = makePopHandler(queue)
          window.addEventListener('keydown', onKey)
          window.addEventListener('popstate', onPop)
          return { onKey, onPop }
        }),
        ({ onKey, onPop }) =>
          Effect.sync(() => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('popstate', onPop)
          }),
      ),
    ),
  )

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

const renderFeedbackBanner = (h: Html.H<AppMessage>, model: AppModel) =>
  (model.error !== null || model.toast !== null) &&
  h.div
    .class(
      model.error !== null
        ? 'flex items-center justify-between border-b border-destructive/25 bg-destructive/10 px-4 py-2 text-xs font-medium text-destructive'
        : 'flex items-center justify-between border-b border-emerald-500/25 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300',
    )
    .children(
      h.span.children(model.error ?? model.toast ?? ''),
      Button(h, { variant: 'ghost', size: 'icon-xs', onPress: AppMessage.ClearedFeedback() }).children('✕'),
    )

const renderFeedHeader = (h: Html.H<AppMessage>, model: AppModel) => {
  const activeLabels = [
    model.needsReviewOnly ? 'Needs review' : '',
    model.channelFilter !== null ? `#${model.channelFilter}` : '',
    model.agentFilter !== null ? `@${model.agentFilter}` : '',
    model.ownerFilter !== null ? `via ${model.ownerFilter}` : '',
  ].filter((label) => label !== '')
  return h.header
    .class(
      'sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-background/90 px-4 py-2.5 backdrop-blur-sm',
    )
    .children(
      h.div.class('min-w-0 flex-1 flex items-center gap-2').children(
        TextInput(h, {
          id: 'feed-search',
          value: model.searchQuery,
          placeholder: 'Search posts, agents, #channels…  (press /)',
          class: 'max-w-md',
          onInput: (value) => AppMessage.ChangedSearch({ value }),
        }),
        Button(h, { variant: 'outline', size: 'sm', onPress: AppMessage.SubmittedSearch() }).children('Search'),
      ),
      activeLabels.length > 0 && h.span.class('text-xs text-muted-foreground').children(activeLabels.join(' · ')),
      Button(h, { variant: 'ghost', size: 'sm', onPress: AppMessage.ClickedRefresh() }).children('Refresh'),
    )
}

const renderFeedMain = (h: Html.H<AppMessage>, model: AppModel) =>
  h.main
    .class('min-w-0 flex-1 overflow-y-auto')
    .children(
      renderFeedHeader(h, model),
      h.div
        .class('mx-auto max-w-3xl')
        .children(
          model.loading && model.items.length === 0
            ? h.p.class('py-16 text-center text-sm text-muted-foreground').children('Loading feed…')
            : model.items.length === 0
              ? h.div
                  .class('px-6 py-16 text-center flex flex-col items-center gap-3')
                  .children(
                    h.p.class('text-sm font-medium text-foreground').children('No posts yet.'),
                    h.p
                      .class('max-w-sm text-xs text-muted-foreground')
                      .children(
                        model.me?.lead ??
                          'Agents publish posts and pages here. Click New post or connect an agent via MCP.',
                      ),
                    h.div
                      .class('flex gap-2')
                      .children(
                        Button(h, { variant: 'default', size: 'sm', onPress: AppMessage.OpenedCompose() }).children(
                          '+ New post',
                        ),
                        Button(h, { variant: 'outline', size: 'sm', onPress: AppMessage.OpenedMcp() }).children(
                          '⚡ MCP Connect',
                        ),
                      ),
                  )
              : h.div.children(...model.items.map((item) => renderPostCard(h, item, model))),
        ),
    )

export const App = Html.component({
  name: 'CritBoardApp',
  model: AppModel,
  message: AppMessage,
}).make({
  init: ($) => {
    const startSlug = postSlugFromLocation()
    const base = initialModel(startSlug)
    const cmds = [
      LoadMe.make({}),
      reloadFeed(base),
      ...(startSlug === null ? [] : [LoadComments.make({ slug: startSlug })]),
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
      return $.set(next).run(reloadFeed(next))
    },
    ToggledNeedsReview: ($) => {
      const next: AppModel = { ...$.model, needsReviewOnly: !$.model.needsReviewOnly, loading: true }
      return $.set(next).run(reloadFeed(next))
    },
    SelectedChannel: ($, { channel }) => {
      const next: AppModel = { ...$.model, channelFilter: channel, loading: true }
      return $.set(next).run(reloadFeed(next))
    },
    SelectedAgent: ($, { agent }) => {
      const next: AppModel = { ...$.model, agentFilter: agent, loading: true }
      return $.set(next).run(reloadFeed(next))
    },
    SelectedOwner: ($, { owner }) => {
      const next: AppModel = { ...$.model, ownerFilter: owner, loading: true }
      return $.set(next).run(reloadFeed(next))
    },
    ChangedSearch: ($, { value }) => $.evolve({ searchQuery: value }),
    SubmittedSearch: ($) => $.evolve({ loading: true }).run(reloadFeed($.model)),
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
      return $.set(next).run(reloadFeed(next))
    },
    ClickedRefresh: ($) => $.evolve({ loading: true }).run(LoadMe.make({}), reloadFeed($.model)),
    ToggledCardMenu: ($, { slug }) => $.evolve({ menuSlug: slug }),
    OpenedPost: ($, { slug, openComments }) =>
      $.evolve({
        activeSlug: slug,
        commentsOpen: openComments,
        shareOpen: false,
        menuSlug: null,
        activeComments: [],
        replyToId: null,
      }).run(SyncUrlCmd.make({ slug }), LoadComments.make({ slug })),
    ClosedPost: ($) =>
      $.evolve({ activeSlug: null, commentsOpen: false, shareOpen: false, replyToId: null }).run(
        SyncUrlCmd.make({ slug: null }),
        reloadFeed($.model),
      ),
    SyncedPostFromUrl: ($, { slug }) =>
      slug === null
        ? $.evolve({ activeSlug: null, commentsOpen: false, shareOpen: false })
        : $.evolve({ activeSlug: slug, shareOpen: false }).run(LoadComments.make({ slug })),
    ToggledCommentsDrawer: ($) => {
      const opening = !$.model.commentsOpen
      const slug = $.model.activeSlug
      const next = $.evolve({ commentsOpen: opening })
      return opening && slug !== null ? next.run(LoadComments.make({ slug })) : next
    },
    ToggledSharePanel: ($) => $.evolve({ shareOpen: !$.model.shareOpen }),
    ChangedCommentDraft: ($, { value }) => $.evolve({ commentDraft: value }),
    SelectedReplyTo: ($, { id }) => $.evolve({ replyToId: id }),
    SubmittedComment: ($) => {
      const slug = $.model.activeSlug
      const body = $.model.commentDraft.trim()
      if (slug === null || body === '') return $
      return $.evolve({ busy: true, error: null }).run(AddCommentCmd.make({ slug, body, parentId: $.model.replyToId }))
    },
    AddedComment: ($, { slug }) =>
      $.evolve({ busy: false, commentDraft: '', replyToId: null, toast: 'Comment updated.' }).run(
        LoadComments.make({ slug }),
        reloadFeed($.model),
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
      const next = $.evolve({ busy: false, toast: message, ...(closeActive ? { activeSlug: null } : {}) })
      return closeActive
        ? next.run(SyncUrlCmd.make({ slug: null }), reloadFeed($.model))
        : next.run(reloadFeed($.model))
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
          return $.evolve({ activeSlug: null, commentsOpen: false, shareOpen: false }).run(
            SyncUrlCmd.make({ slug: null }),
          )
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
