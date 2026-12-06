/** Root `@effect/ui` crit coordination board, `@yielded/auth` LoginView, and click-to-expand Viewer Shell. */
import { Html } from '@effect/ui/html'
import {
  agentFieldPatch,
  clearedFiltersModel,
  closedPostModel,
  composePatch,
  feedFiltersEqual,
  formatCommentBody,
  openedPostModel,
  parseCsv,
  reloadFeed,
  shortcutSubscription,
  syncUrl,
} from './AppHelpers.ts'
import { AppMessage, AppModel, handoffPromptOf, initialModel } from './AppModel.ts'
import {
  EnrollPasskeyCmd,
  LoadOAuthGrantsCmd,
  LoadPasskeysCmd,
  LogoutCmd,
  RemovePasskeyCmd,
  RequestEmailCodeCmd,
  RevokeOAuthGrantCmd,
  SignInPasskeyCmd,
  VerifyEmailCodeCmd,
} from './AuthCommands.ts'
import {
  AddCommentCmd,
  ApplyComposeFormatCmd,
  AutoPostScrawlCmd,
  ClearPasswordCmd,
  ControlScrawlCmd,
  ControlVoiceCmd,
  CopyTextCmd,
  CreatePostCmd,
  CreateShareLinkCmd,
  DeleteCommentCmd,
  LoadComments,
  LoadMe,
  LoadTokens,
  MintTokenCmd,
  NotifyFrameCmd,
  RemovePageCmd,
  RevokeLinksCmd,
  RevokeTokenCmd,
  ScheduleSearchCmd,
  SetCommentStatusCmd,
  SetKeepCmd,
  SetPasswordCmd,
  SetVisibilityCmd,
  TriggerAttachPickerCmd,
  UploadCommentAttachmentCmd,
} from './Commands.ts'
import { readLocationUrlState } from './UrlState.ts'
import { renderChannelRail, renderMobileChannelDrawer } from './views/ChannelRail.ts'
import { renderComposeModal } from './views/ComposeEditor.ts'
import { renderFeedbackBanner, renderFeedMain } from './views/FeedMain.ts'
import { renderLoginView } from './views/LoginView.ts'
import { renderMcpModal, renderShareLinkModal } from './views/Modals.ts'
import { renderViewerShell } from './views/ViewerShell.ts'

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

  subscriptions: ({ model }) => [!model.authRequired && shortcutSubscription()],

  update: {
    RequiredAuth: ($) => $.evolve({ authRequired: true, loading: false, busy: false, error: null }),
    ChangedLoginField: ($, { field, value }) =>
      $.evolve(field === 'email' ? { loginEmail: value } : { loginCode: value }),
    ResetLoginCode: ($) => $.evolve({ loginCodeSent: false, loginCode: '', error: null }),
    SubmittedEmailRequest: ($) =>
      $.evolve({ busy: true, error: null }).run(RequestEmailCodeCmd.make({ email: $.model.loginEmail })),
    SentEmailCode: ($) => $.evolve({ busy: false, loginCodeSent: true, error: null }),
    SubmittedEmailVerify: ($) =>
      $.evolve({ busy: true, error: null }).run(
        VerifyEmailCodeCmd.make({ email: $.model.loginEmail, code: $.model.loginCode }),
      ),
    ClickedPasskeySignIn: ($) => $.evolve({ busy: true, error: null }).run(SignInPasskeyCmd.make({})),
    SignedIn: ($) => {
      const next: AppModel = {
        ...$.model,
        authRequired: false,
        busy: false,
        loading: true,
        loginCodeSent: false,
        loginCode: '',
        error: null,
      }
      const cmds = [
        LoadMe.make({}),
        reloadFeed(next),
        ...(next.activeSlug === null ? [] : [LoadComments.make({ slug: next.activeSlug })]),
      ]
      return $.set(next).run(...cmds)
    },
    ClickedLogout: ($) => $.evolve({ busy: true, mobileNavOpen: false }).run(LogoutCmd.make({})),
    LoggedOut: ($) => $.set({ ...initialModel(), authRequired: true, loading: false, toast: 'Signed out.' }),
    LoadedMe: ($, { me }) => $.evolve({ me, authRequired: false }),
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
    LoadedGrants: ($, { grants }) => $.evolve({ grants: [...grants] }),
    LoadedPasskeys: ($, { passkeys }) => $.evolve({ passkeys: [...passkeys] }),
    ChangedPasskeyName: ($, { value }) => $.evolve({ newPasskeyName: value }),
    ClickedEnrollPasskey: ($) =>
      $.evolve({ busy: true, error: null }).run(EnrollPasskeyCmd.make({ name: $.model.newPasskeyName })),
    EnrolledPasskey: ($) =>
      $.evolve({ busy: false, newPasskeyName: '', toast: 'Passkey added.' }).run(LoadPasskeysCmd.make({})),
    ClickedRemovePasskey: ($, { credentialId }) =>
      $.evolve({ busy: true, error: null }).run(RemovePasskeyCmd.make({ credentialId })),
    RemovedPasskey: ($, { credentialId }) =>
      $.evolve({
        busy: false,
        passkeys: $.model.passkeys.filter((pk) => pk.credentialId !== credentialId),
        toast: 'Passkey removed.',
      }),
    ClickedRevokeGrant: ($, { grantId }) =>
      $.evolve({ busy: true, error: null }).run(RevokeOAuthGrantCmd.make({ grantId })),
    RevokedGrant: ($, { grantId }) =>
      $.evolve({
        busy: false,
        grants: $.model.grants.filter((g) => g.grantId !== grantId),
        toast: 'Revoked OAuth connection.',
      }),
    ToggledNeedsReview: ($) => {
      const next: AppModel = { ...$.model, needsReviewOnly: !$.model.needsReviewOnly, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    SelectedChannel: ($, { channel }) => {
      const next: AppModel = { ...$.model, channelFilter: channel, mobileNavOpen: false, loading: true }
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
    ToggledMobileNav: ($) => $.evolve({ mobileNavOpen: !$.model.mobileNavOpen }),
    ClosedMobileNav: ($) => $.evolve({ mobileNavOpen: false }),
    ChangedSearch: ($, { value }) => $.evolve({ searchQuery: value }).run(ScheduleSearchCmd.make({ query: value })),
    DebouncedSearchReady: ($, { query }) => {
      if ($.model.searchQuery !== query) return $
      const next: AppModel = { ...$.model, loading: true }
      return $.set(next).run(syncUrl(next, true), reloadFeed(next))
    },
    SubmittedSearch: ($) => {
      const next: AppModel = { ...$.model, loading: true }
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    ClearedFilters: ($) => {
      const next = clearedFiltersModel($.model)
      return $.set(next).run(syncUrl(next), reloadFeed(next))
    },
    ClickedRefresh: ($) => $.evolve({ loading: true }).run(LoadMe.make({}), reloadFeed($.model)),
    ToggledCardMenu: ($, { slug }) => $.evolve({ menuSlug: slug }),
    OpenedPost: ($, { slug, openComments }) => {
      const next = openedPostModel($.model, slug, openComments)
      return $.set(next).run(syncUrl(next), LoadComments.make({ slug }))
    },
    ClosedPost: ($) => {
      const wasScrawl = $.model.scrawlOpen
      const wasVoice = $.model.voiceListening
      const next = closedPostModel($.model)
      return $.set(next).run(
        ...(wasScrawl ? [ControlScrawlCmd.make({ open: false, holdMode: false, currentDraft: '' })] : []),
        ...(wasVoice ? [ControlVoiceCmd.make({ action: 'stop' })] : []),
        syncUrl(next),
        reloadFeed(next),
      )
    },
    SyncedFromUrl: ($, { state }) => {
      const filtersChanged = !feedFiltersEqual($.model, state)
      const postChanged = $.model.activeSlug !== state.post
      const next: AppModel = {
        ...$.model,
        needsReviewOnly: state.review,
        channelFilter: state.channel,
        agentFilter: state.agent,
        ownerFilter: state.owner,
        searchQuery: state.q,
        activeSlug: state.post,
        commentsOpen: state.post !== null && state.comments,
        shareOpen: false,
        mobileNavOpen: false,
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
    ToggledScrawl: ($) => {
      const nextOpen = !$.model.scrawlOpen
      return $.evolve({ scrawlOpen: nextOpen, error: null }).run(
        ControlScrawlCmd.make({ open: nextOpen, holdMode: false, currentDraft: $.model.commentDraft }),
      )
    },
    StartedHoldScrawl: ($) => {
      if ($.model.scrawlOpen || $.model.activeSlug === null) return $
      return $.evolve({ scrawlOpen: true, error: null }).run(
        ControlScrawlCmd.make({ open: true, holdMode: true, currentDraft: $.model.commentDraft }),
      )
    },
    ClosedScrawl: ($) => $.evolve({ scrawlOpen: false }),
    AutoPostScrawl: ($, { base64, contentType, anchorText, spokenText }) => {
      const slug = $.model.activeSlug
      if (slug === null) return $.evolve({ scrawlOpen: false })
      const next: AppModel = {
        ...$.model,
        scrawlOpen: false,
        commentsOpen: true,
        busy: true,
        commentDraft: '',
        commentAttachment: null,
        error: null,
      }
      return $.set(next).run(
        syncUrl(next, true),
        AutoPostScrawlCmd.make({
          slug,
          base64,
          contentType,
          anchor: $.model.selectedAnchor?.anchor ?? 'post',
          anchorText: anchorText || $.model.selectedAnchor?.anchorText || '',
          spokenText,
        }),
      )
    },
    AttachScrawlDraft: ($, { base64, contentType, anchorText }) =>
      $.evolve({ scrawlOpen: false, commentsOpen: true, busy: true, error: null }).run(
        UploadCommentAttachmentCmd.make({ base64, contentType, anchorText }),
      ),
    UploadedCommentAttachment: ($, { url, previewDataUrl, anchorText }) =>
      $.evolve({
        busy: false,
        commentsOpen: true,
        commentAttachment: { url, previewDataUrl },
        selectedAnchor: $.model.selectedAnchor ?? (anchorText === '' ? null : { anchor: 'post', anchorText }),
        toast: 'Screenshot attached — type or dictate a note and tap Post.',
      }),
    RemovedCommentAttachment: ($) => $.evolve({ commentAttachment: null }),
    ClickedToggleVoice: ($) => $.run(ControlVoiceCmd.make({ action: 'toggle', currentDraft: $.model.commentDraft })),
    ChangedVoiceState: ($, { listening }) => $.evolve({ voiceListening: listening }),
    ToggledVoiceLang: ($) => {
      const nextLang = $.model.voiceLang === 'en-US' ? 'sl-SI' : 'en-US'
      return $.evolve({ voiceLang: nextLang }).run(ControlVoiceCmd.make({ action: 'lang', lang: nextLang }))
    },
    ChangedCommentDraft: ($, { value }) => $.evolve({ commentDraft: value }),
    SelectedReplyTo: ($, { id }) => $.evolve({ replyToId: id, confirmDeleteCommentId: null }),
    SubmittedComment: ($) => {
      const slug = $.model.activeSlug
      const rawText = $.model.commentDraft.trim()
      const att = $.model.commentAttachment
      if (slug === null || (rawText === '' && att === null)) return $
      const body = formatCommentBody(rawText, att?.url ?? null)
      const parent =
        $.model.replyToId === null ? undefined : $.model.activeComments.find((c) => c.id === $.model.replyToId)
      const anchor = parent?.anchor ?? $.model.selectedAnchor?.anchor ?? 'post'
      const anchorText = parent?.anchorText ?? $.model.selectedAnchor?.anchorText ?? ''
      const stopVoice = $.model.voiceListening ? [ControlVoiceCmd.make({ action: 'stop' })] : []
      return $.evolve({ busy: true, voiceListening: false, error: null }).run(
        ...stopVoice,
        AddCommentCmd.make({ slug, body, parentId: $.model.replyToId, anchor, anchorText }),
      )
    },
    AddedComment: ($, { slug }) =>
      $.evolve({
        busy: false,
        commentDraft: '',
        commentAttachment: null,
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
    OpenedCompose: ($) => $.evolve({ composeOpen: true, composeTab: 'write', mobileNavOpen: false, error: null }),
    ClosedCompose: ($) => $.evolve({ composeOpen: false }),
    SelectedComposeTab: ($, { tab }) => $.evolve({ composeTab: tab }),
    ChangedComposeField: ($, { field, value }) => $.evolve(composePatch(field, value)),
    ClickedComposeFormat: ($, { kind }) =>
      $.run(ApplyComposeFormatCmd.make({ kind, fallbackBody: $.model.composeBody })),
    ClickedAttachFile: ($) => $.run(TriggerAttachPickerCmd.make({})),
    AttachedComposeFiles: ($, { files, body }) => {
      const existing = $.model.composeAttachments.filter((att) => !files.some((next) => next.path === att.path))
      return $.evolve({
        composeAttachments: [...existing, ...files],
        composeBody: body,
        toast: `Attached ${files.length} file${files.length === 1 ? '' : 's'}.`,
      })
    },
    RemovedComposeAttachment: ($, { path }) =>
      $.evolve({ composeAttachments: $.model.composeAttachments.filter((att) => att.path !== path) }),
    SubmittedCompose: ($) =>
      $.evolve({ busy: true, error: null }).run(
        CreatePostCmd.make({
          title: $.model.composeTitle.trim(),
          body: $.model.composeBody.trim(),
          channel: $.model.composeChannel.trim(),
          refs: parseCsv($.model.composeRefs),
          attachments: [...$.model.composeAttachments],
        }),
      ),
    CreatedPost: ($, { slug }) =>
      $.evolve({
        busy: false,
        composeOpen: false,
        composeTab: 'write',
        composeTitle: '',
        composeChannel: '',
        composeRefs: '',
        composeBody: '',
        composeAttachments: [],
        toast: `Published ${slug}.`,
      }).run(reloadFeed($.model)),
    OpenedMcp: ($) =>
      $.evolve({ mcpOpen: true, mobileNavOpen: false, mintedAgent: null, error: null }).run(
        LoadTokens.make({}),
        LoadOAuthGrantsCmd.make({}),
        LoadPasskeysCmd.make({}),
      ),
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
        if ($.model.mobileNavOpen) return $.evolve({ mobileNavOpen: false })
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
    model.authRequired
      ? renderLoginView(h, model)
      : h.div
          .class('flex h-full flex-col bg-background text-foreground')
          .children(
            renderFeedbackBanner(h, model),
            model.activeSlug !== null
              ? h.div.class('min-h-0 flex-1').children(renderViewerShell(h, model.activeSlug, model))
              : h.div
                  .class('flex min-h-0 flex-1 flex-row')
                  .children(renderChannelRail(h, model), renderFeedMain(h, model)),
            renderMobileChannelDrawer(h, model),
            renderComposeModal(h, model),
            renderShareLinkModal(h, model),
            renderMcpModal(h, model),
          ),
})
