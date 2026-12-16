/** `effect/ui` Commands for the crit coordination feed, viewer shell, comments, share controls, and MCP tokens. */
import { Command } from '@effect/ui'
import { Effect, Schema } from 'effect'
import { Visibility } from '../../src/Model.ts'
import { ApiClient, AuthRequiredError } from './ApiClient.ts'
import { AppMessage, ComposeAttachmentSchema, ComposeFormatKind } from './AppModel.ts'
import { closeScrawlOverlay, openScrawlOverlay, setShiftDrawEnabled } from './ScrawlAnnotator.ts'
import { formatUrlState, UrlState } from './UrlState.ts'
import {
  consumeActiveSpokenText,
  setVoiceLang,
  startVoiceDictation,
  stopVoiceDictation,
  toggleVoiceDictation,
} from './VoiceDictation.ts'

const errMsg = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

const runApi = <A>(run: () => Promise<A>, onSuccess: (value: A) => AppMessage) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      cause instanceof AuthRequiredError
        ? AppMessage.RequiredAuth()
        : AppMessage.FailedAction({ message: errMsg(cause) }),
  }).pipe(Effect.match({ onSuccess, onFailure: (msg) => msg }))

export const LoadMe = Command.make('LoadMe', { args: {} }, () =>
  runApi(
    () => ApiClient.getMe(),
    (me) => AppMessage.LoadedMe({ me }),
  ),
)

export const LoadFeed = Command.make(
  'LoadFeed',
  {
    args: {
      channel: Schema.NullOr(Schema.String),
      agent: Schema.NullOr(Schema.String),
      owner: Schema.NullOr(Schema.String),
      needsReview: Schema.Boolean,
      q: Schema.String,
    },
  },
  (args) =>
    runApi(
      () => ApiClient.getFeed(args),
      (feed) =>
        AppMessage.LoadedFeed({
          items: [...feed.items],
          channels: [...feed.channels],
          agents: [...feed.agents],
          owners: [...feed.owners],
        }),
    ),
)

export const ScheduleSearchCmd = Command.make('ScheduleSearchCmd', { args: { query: Schema.String } }, ({ query }) =>
  Effect.sleep('220 millis').pipe(Effect.as(AppMessage.DebouncedSearchReady({ query }))),
)

export const LoadComments = Command.make('LoadComments', { args: { slug: Schema.String } }, ({ slug }) =>
  runApi(
    () => ApiClient.getComments(slug),
    ({ comments }) => AppMessage.LoadedComments({ slug, comments: [...comments] }),
  ),
)

export const AddCommentCmd = Command.make(
  'AddCommentCmd',
  {
    args: {
      slug: Schema.String,
      body: Schema.String,
      parentId: Schema.NullOr(Schema.String),
      anchor: Schema.String,
      anchorText: Schema.String,
    },
  },
  (args) =>
    runApi(
      () => ApiClient.addComment(args),
      () => AppMessage.AddedComment({ slug: args.slug }),
    ),
)

export const DeleteCommentCmd = Command.make(
  'DeleteCommentCmd',
  { args: { slug: Schema.String, commentId: Schema.String } },
  ({ slug, commentId }) =>
    runApi(
      () => ApiClient.deleteComment(slug, commentId),
      () => AppMessage.AddedComment({ slug }),
    ),
)

export const SetCommentStatusCmd = Command.make(
  'SetCommentStatusCmd',
  { args: { slug: Schema.String, commentId: Schema.String, status: Schema.Literals(['open', 'resolved']) } },
  ({ slug, commentId, status }) =>
    runApi(
      () => ApiClient.setCommentStatus(slug, commentId, status),
      () => AppMessage.AddedComment({ slug }),
    ),
)

export const CreatePostCmd = Command.make(
  'CreatePostCmd',
  {
    args: {
      title: Schema.String,
      body: Schema.String,
      channel: Schema.String,
      refs: Schema.Array(Schema.String),
      attachments: Schema.Array(ComposeAttachmentSchema),
    },
  },
  ({ title, body, channel, refs, attachments }) =>
    runApi(
      () =>
        ApiClient.createPost({
          title,
          body,
          ...(channel.trim() === '' ? {} : { channel: channel.trim() }),
          ...(refs.length === 0 ? {} : { refs }),
          ...(attachments.length === 0
            ? {}
            : {
                attachments: attachments.map((att) => ({
                  path: att.path,
                  base64: att.base64,
                  contentType: att.contentType,
                })),
              }),
        }),
      ({ page }) => AppMessage.CreatedPost({ slug: page.slug }),
    ),
)

const applyFormatToSelection = (
  kind: typeof ComposeFormatKind.Type,
  text: string,
  start: number,
  end: number,
): { readonly next: string; readonly cursor: number } => {
  const sel = text.slice(start, end)
  const before = text.slice(0, start)
  const after = text.slice(end)
  const wrap = (left: string, right: string, fallback: string) => {
    const inner = sel || fallback
    return { next: `${before}${left}${inner}${right}${after}`, cursor: start + left.length + inner.length }
  }
  switch (kind) {
    case 'h2':
      return wrap('## ', '', 'Heading')
    case 'bold':
      return wrap('**', '**', 'bold text')
    case 'italic':
      return wrap('*', '*', 'italic')
    case 'code':
      return sel.includes('\n') ? wrap('\n```\n', '\n```\n', 'code') : wrap('`', '`', 'code')
    case 'quote':
      return wrap('> ', '', 'Quote')
    case 'list':
      return wrap('- ', '', 'List item')
    case 'link':
      return wrap('[', '](https://)', 'link text')
  }
}

/** Applies a Markdown toolbar button at the live selection in `#crit-compose-body`. */
export const ApplyComposeFormatCmd = Command.make(
  'ApplyComposeFormatCmd',
  { args: { kind: ComposeFormatKind, fallbackBody: Schema.String } },
  ({ kind, fallbackBody }) =>
    Effect.sync(() => {
      const box = typeof document === 'undefined' ? null : document.getElementById('crit-compose-body')
      if (box instanceof HTMLTextAreaElement) {
        const start = box.selectionStart ?? box.value.length
        const end = box.selectionEnd ?? box.value.length
        const { next, cursor } = applyFormatToSelection(kind, box.value, start, end)
        box.value = next
        box.focus()
        box.setSelectionRange(cursor, cursor)
        return AppMessage.ChangedComposeField({ field: 'body', value: next })
      }
      const { next } = applyFormatToSelection(kind, fallbackBody, fallbackBody.length, fallbackBody.length)
      return AppMessage.ChangedComposeField({ field: 'body', value: next })
    }),
)

/** Opens the hidden file input for attaching images or files to a post. */
export const TriggerAttachPickerCmd = Command.make('TriggerAttachPickerCmd', { args: {} }, () =>
  Effect.sync(() => {
    const input = typeof document === 'undefined' ? null : document.getElementById('crit-compose-file')
    if (input instanceof HTMLInputElement) input.click()
    return AppMessage.ClearedFeedback()
  }),
)

export const SetVisibilityCmd = Command.make(
  'SetVisibilityCmd',
  { args: { slug: Schema.String, visibility: Visibility } },
  ({ slug, visibility }) =>
    runApi(
      () => ApiClient.setVisibility(slug, visibility),
      ({ page }) =>
        AppMessage.CompletedPageAction({
          message: `${page.slug} is now ${page.visibility === 'public' ? 'public (/p/)' : 'team only'}.`,
          removedSlug: null,
        }),
    ),
)

export const CreateShareLinkCmd = Command.make('CreateShareLinkCmd', { args: { slug: Schema.String } }, ({ slug }) =>
  runApi(
    () => ApiClient.createLink(slug),
    (link) => AppMessage.CreatedLink({ slug, link }),
  ),
)

export const RevokeLinksCmd = Command.make('RevokeLinksCmd', { args: { slug: Schema.String } }, ({ slug }) =>
  runApi(
    () => ApiClient.revokeLinks(slug),
    ({ revoked }) =>
      AppMessage.CompletedPageAction({
        message: `Revoked ${revoked} share link${revoked === 1 ? '' : 's'} on ${slug}.`,
        removedSlug: null,
      }),
  ),
)

export const SetPasswordCmd = Command.make(
  'SetPasswordCmd',
  { args: { slug: Schema.String, password: Schema.String } },
  ({ slug, password }) =>
    runApi(
      () => ApiClient.setPassword(slug, password),
      () => AppMessage.CompletedPageAction({ message: `Partner password set on ${slug}.`, removedSlug: null }),
    ),
)

export const ClearPasswordCmd = Command.make('ClearPasswordCmd', { args: { slug: Schema.String } }, ({ slug }) =>
  runApi(
    () => ApiClient.clearPassword(slug),
    () => AppMessage.CompletedPageAction({ message: `Partner password removed from ${slug}.`, removedSlug: null }),
  ),
)

export const SetKeepCmd = Command.make(
  'SetKeepCmd',
  { args: { slug: Schema.String, keep: Schema.Boolean } },
  ({ slug, keep }) =>
    runApi(
      () => ApiClient.setKeep(slug, keep),
      ({ page }) =>
        AppMessage.CompletedPageAction({
          message: page.keep ? `Pinned ${page.slug} (exempt from expiry).` : `Unpinned ${page.slug}.`,
          removedSlug: null,
        }),
    ),
)

export const RemovePageCmd = Command.make('RemovePageCmd', { args: { slug: Schema.String } }, ({ slug }) =>
  runApi(
    () => ApiClient.removePage(slug),
    () => AppMessage.CompletedPageAction({ message: `Removed ${slug}.`, removedSlug: slug }),
  ),
)

export const LoadTokens = Command.make('LoadTokens', { args: {} }, () =>
  runApi(
    () => ApiClient.listTokens(),
    ({ tokens }) => AppMessage.LoadedTokens({ tokens: [...tokens] }),
  ),
)

export const MintTokenCmd = Command.make(
  'MintTokenCmd',
  { args: { agentSlug: Schema.String, agentName: Schema.String, ownerName: Schema.String } },
  (args) =>
    runApi(
      () => ApiClient.mintToken(args),
      (minted) => AppMessage.MintedToken({ minted }),
    ),
)

export const RevokeTokenCmd = Command.make('RevokeTokenCmd', { args: { id: Schema.String } }, ({ id }) =>
  runApi(
    () => ApiClient.revokeToken(id),
    () => AppMessage.RevokedToken({ id }),
  ),
)

export const CopyTextCmd = Command.make(
  'CopyTextCmd',
  { args: { text: Schema.String, label: Schema.String } },
  ({ text, label }) =>
    runApi(
      async () => {
        if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
          await navigator.clipboard.writeText(text)
        }
      },
      () => AppMessage.CopiedText({ label }),
    ),
)

export const SyncUrlCmd = Command.make(
  'SyncUrlCmd',
  { args: { state: UrlState, replace: Schema.Boolean, title: Schema.optionalKey(Schema.String) } },
  ({ state, replace, title }) =>
    Effect.sync(() => {
      if (typeof window === 'undefined') return AppMessage.ClearedFeedback()
      const next = formatUrlState(state)
      if (`${window.location.pathname}${window.location.search}` !== next) {
        if (replace) window.history.replaceState(null, '', next)
        else window.history.pushState(null, '', next)
      }
      if (typeof document !== 'undefined' && title !== undefined && title.trim() !== '') {
        document.title = title
      }
      return AppMessage.ClearedFeedback()
    }),
)

/** Sends refresh or anchor-scroll instructions into the same-origin Viewer Shell iframe. */
export const NotifyFrameCmd = Command.make(
  'NotifyFrameCmd',
  {
    args: {
      action: Schema.Literals(['refresh', 'focus']),
      anchor: Schema.NullOr(Schema.String),
    },
  },
  ({ action, anchor }) =>
    Effect.sync(() => {
      if (typeof document === 'undefined' || typeof window === 'undefined') return AppMessage.ClearedFeedback()
      const frame = document.getElementById('crit-viewer-frame')
      if (frame instanceof HTMLIFrameElement && frame.contentWindow !== null) {
        const message = action === 'refresh' ? { type: 'crit:refresh-comments' } : { type: 'crit:focus-anchor', anchor }
        frame.contentWindow.postMessage(message, window.location.origin)
      }
      return AppMessage.ClearedFeedback()
    }),
)

/** Persists and applies the selected light or dark board theme to `<html data-theme>`. */
export const ApplyThemeCmd = Command.make(
  'ApplyThemeCmd',
  { args: { theme: Schema.Literals(['light', 'dark']) } },
  ({ theme }) =>
    Effect.sync(() => {
      if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('crit-theme', theme)
        } catch {
          // Ignore private-mode storage restrictions.
        }
      }
      return AppMessage.ClearedFeedback()
    }),
)

/** Uploads a Scrawl screenshot and attaches it to the open comment composer (used when drawing silently on touch). */
export const UploadCommentAttachmentCmd = Command.make(
  'UploadCommentAttachmentCmd',
  {
    args: {
      base64: Schema.String,
      contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
      anchorText: Schema.String,
    },
  },
  ({ base64, contentType, anchorText }) =>
    runApi(
      async () => {
        const uploaded = await ApiClient.uploadCommentAttachment({ base64, contentType })
        return {
          url: uploaded.url,
          previewDataUrl: `data:${contentType};base64,${base64}`,
          anchorText,
        }
      },
      (result) => AppMessage.UploadedCommentAttachment(result),
    ),
)

/** Uploads an optional Scrawl screenshot and immediately posts the comment + image to the right sidebar. */
export const AutoPostScrawlCmd = Command.make(
  'AutoPostScrawlCmd',
  {
    args: {
      slug: Schema.String,
      base64: Schema.NullOr(Schema.String),
      contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
      anchor: Schema.String,
      anchorText: Schema.String,
      spokenText: Schema.String,
    },
  },
  ({ slug, base64, contentType, anchor, anchorText, spokenText }) =>
    runApi(
      async () => {
        let imgLine = ''
        if (base64 !== null) {
          const uploaded = await ApiClient.uploadCommentAttachment({ base64, contentType })
          imgLine = `![Annotation](${uploaded.url})`
        }
        const text = spokenText.trim()
        const body = imgLine === '' ? text : text === '' ? imgLine : `${text}\n\n${imgLine}`
        await ApiClient.addComment({
          slug,
          body,
          parentId: null,
          anchor,
          anchorText,
        })
      },
      () => AppMessage.AddedComment({ slug }),
    ),
)

/** Opens or closes the Scrawl drawing overlay on top of the active iframe. */
export const ControlScrawlCmd = Command.make(
  'ControlScrawlCmd',
  { args: { open: Schema.Boolean, holdMode: Schema.Boolean, currentDraft: Schema.String } },
  ({ open, holdMode, currentDraft }) =>
    Effect.sync(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return AppMessage.ClearedFeedback()
      if (!open) {
        closeScrawlOverlay()
        return AppMessage.ClearedFeedback()
      }
      openScrawlOverlay(
        {
          onAutoPost: (detail) => window.dispatchEvent(new CustomEvent('crit:scrawl-autopost', { detail })),
          onAttachDraft: (detail) => window.dispatchEvent(new CustomEvent('crit:scrawl-attach', { detail })),
          onClosed: () => window.dispatchEvent(new CustomEvent('crit:scrawl-closed')),
          onError: (message) => window.dispatchEvent(new CustomEvent('crit:scrawl-error', { detail: { message } })),
          onVoiceTranscript: (value) =>
            window.dispatchEvent(new CustomEvent('crit:voice-transcript', { detail: { value } })),
          onVoiceState: (listening) =>
            window.dispatchEvent(new CustomEvent('crit:voice-state', { detail: { listening } })),
        },
        { holdMode },
      )
      return AppMessage.ClearedFeedback()
    }),
)

const makeVoiceCallbacks = (currentDraft?: string) => ({
  getBaseText: () => {
    const box = document.getElementById('crit-comment-input')
    return box instanceof HTMLTextAreaElement ? box.value : (currentDraft ?? '')
  },
  onTranscript: (value: string) =>
    window.dispatchEvent(new CustomEvent('crit:voice-transcript', { detail: { value } })),
  onStateChange: (active: boolean) =>
    window.dispatchEvent(new CustomEvent('crit:voice-state', { detail: { listening: active } })),
  onError: (message: string) => window.dispatchEvent(new CustomEvent('crit:scrawl-error', { detail: { message } })),
})

/** Enables or disables review mode: arms/disarms Shift-to-draw and starts/stops continuous microphone dictation. */
export const ControlReviewModeCmd = Command.make(
  'ControlReviewModeCmd',
  { args: { enabled: Schema.Boolean, currentDraft: Schema.String } },
  ({ enabled, currentDraft }) =>
    Effect.sync(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return AppMessage.ClearedFeedback()
      setShiftDrawEnabled(enabled)
      if (!enabled) {
        closeScrawlOverlay()
        stopVoiceDictation()
        return AppMessage.ChangedVoiceState({ listening: false })
      }
      const listening = startVoiceDictation(makeVoiceCallbacks(currentDraft), { autoRestart: true })
      return AppMessage.ChangedVoiceState({ listening })
    }),
)

/** Starts, stops, resets, or switches language for live Web Speech dictation into `#crit-comment-input`. */
export const ControlVoiceCmd = Command.make(
  'ControlVoiceCmd',
  {
    args: {
      action: Schema.Literals(['toggle', 'stop', 'lang', 'reset']),
      lang: Schema.optionalKey(Schema.Literals(['en-US', 'sl-SI'])),
      currentDraft: Schema.optionalKey(Schema.String),
    },
  },
  ({ action, lang, currentDraft }) =>
    Effect.sync(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return AppMessage.ClearedFeedback()
      if (action === 'stop') {
        stopVoiceDictation()
        return AppMessage.ChangedVoiceState({ listening: false })
      }
      if (action === 'reset') {
        consumeActiveSpokenText()
        return AppMessage.ClearedFeedback()
      }
      if (action === 'lang' && lang !== undefined) {
        setVoiceLang(lang)
        return AppMessage.ClearedFeedback()
      }
      const listening = toggleVoiceDictation(makeVoiceCallbacks(currentDraft))
      return AppMessage.ChangedVoiceState({ listening })
    }),
)
