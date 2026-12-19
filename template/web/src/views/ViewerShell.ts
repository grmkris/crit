/**
 * Viewer Shell (`/<slug>/`): wraps the raw page (`/_crit/raw/<slug>/`) in a full-height same-origin
 * iframe with a slim coordination top bar, Share/Visibility popover, and slide-over Comments Drawer.
 */
import type { Html } from 'effect/ui/html'
import type { CommentView } from '../../../src/CommentModel.ts'
import type { FeedItemView } from '../../../src/Model.ts'
import { activeItemOf, AppMessage, type AppModel, relativeTime } from '../AppModel.ts'
import { Avatar, Badge, Button, LinkButton, TextArea, TextInput } from '../ui/primitives.ts'
import { renderLinkControls } from './PostCard.ts'

const renderSharePanel = (h: Html.H<AppMessage>, item: FeedItemView, model: AppModel) => {
  if (!model.shareOpen) return false
  const isPublic = item.visibility === 'public'
  const canPublic = model.me?.publicPages === true
  const canShare = model.me?.sharing === true
  const teamAuth = model.me?.teamAuth === true
  return h.div.class('border-b border-border bg-card px-4 py-3 text-xs flex flex-wrap items-center gap-3').children(
    h.div.class('flex items-center gap-2').children(
      Badge(h, { variant: isPublic ? 'ok' : 'secondary' }).children(isPublic ? 'Public (/p/)' : 'Team only'),
      (isPublic || canPublic) &&
        Button(h, {
          variant: 'outline',
          size: 'xs',
          onPress: AppMessage.ClickedVisibility({ slug: item.slug, visibility: isPublic ? 'team' : 'public' }),
        }).children(isPublic ? 'Make private' : 'Make public'),
      isPublic &&
        h.a
          .attr('href', `/p/${item.slug}/`)
          .attr('target', '_blank')
          .attr('rel', 'noreferrer')
          .class('text-sky-600 dark:text-sky-400 hover:underline')
          .children(`/p/${item.slug}/ ↗`),
    ),
    canShare &&
      h.div.class('flex items-center gap-2 border-l border-border pl-3').children(renderLinkControls(h, item, true)),
    teamAuth &&
      h.div.class('flex items-center gap-1.5 border-l border-border pl-3').children(
        item.hasPassword
          ? h.div.class('flex items-center gap-1.5').children(
              Badge(h, { variant: 'warn' }).children('Partner password active'),
              Button(h, {
                variant: 'outline',
                size: 'xs',
                onPress: AppMessage.ClickedClearPassword({ slug: item.slug }),
              }).children('Remove'),
            )
          : h.div.class('flex items-center gap-1.5').children(
              TextInput(h, {
                type: 'password',
                value: model.passwordDraft,
                placeholder: 'Partner password',
                class: 'h-6 w-36 text-xs',
                onInput: (value) => AppMessage.ChangedPasswordDraft({ value }),
              }),
              Button(h, {
                variant: 'outline',
                size: 'xs',
                onPress: AppMessage.SubmittedPassword({ slug: item.slug }),
              }).children('Set'),
            ),
      ),
    h.a
      .attr('href', `/_crit/raw/${encodeURIComponent(item.slug)}/`)
      .attr('target', '_blank')
      .attr('rel', 'noreferrer')
      .class('sm:hidden text-sky-600 dark:text-sky-400 hover:underline')
      .children('Open standalone ↗'),
  )
}

interface ThreadGroup {
  readonly root: CommentView
  readonly replies: ReadonlyArray<CommentView>
}

const groupComments = (comments: ReadonlyArray<CommentView>): ReadonlyArray<ThreadGroup> => {
  const byParent = new Map<string, Array<CommentView>>()
  const roots: Array<CommentView> = []
  for (const comment of comments) {
    if (comment.parentId === null) {
      roots.push(comment)
    } else {
      const list = byParent.get(comment.parentId) ?? []
      list.push(comment)
      byParent.set(comment.parentId, list)
    }
  }
  return roots.map((root) => ({ root, replies: byParent.get(root.id) ?? [] }))
}

const ATTACHMENT_IMG_RE = /!\[([^\]]*)\]\((\/_crit\/attachments\/[0-9a-f]{64}\.(?:jpg|jpeg|png|webp))\)/gu

/** Renders comment body text plus any embedded Scrawl screenshot attachments as clickable inline thumbnails. */
const renderCommentBody = (h: Html.H<AppMessage>, body: string, sizeClass: string) => {
  const images: Array<{ readonly alt: string; readonly url: string }> = []
  const textOnly = body
    .replaceAll(ATTACHMENT_IMG_RE, (_, alt: string, url: string) => {
      images.push({ alt: alt || 'Annotation', url })
      return ''
    })
    .trim()
  return h.div
    .class('mt-1.5 flex flex-col gap-2')
    .children(
      textOnly !== '' && h.p.class(`whitespace-pre-wrap leading-relaxed ${sizeClass}`).children(textOnly),
      ...images.map((img) =>
        h.a
          .attr('href', img.url)
          .attr('target', '_blank')
          .attr('rel', 'noreferrer')
          .attr('title', 'Open full-resolution annotated screenshot')
          .class(
            'block overflow-hidden rounded-lg border border-border bg-muted/30 hover:border-sky-500/60 transition-colors',
          )
          .children(
            h.img
              .attr('src', img.url)
              .attr('alt', img.alt)
              .attr('loading', 'lazy')
              .class('max-h-56 w-full object-contain bg-background'),
          ),
      ),
    )
}

const renderDeleteAction = (
  h: Html.H<AppMessage>,
  slug: string,
  comment: CommentView,
  confirmDeleteId: string | null,
) =>
  comment.mine &&
  Button(h, {
    variant: confirmDeleteId === comment.id ? 'destructive' : 'ghost',
    size: 'xs',
    onPress: AppMessage.ClickedDeleteComment({ slug, commentId: comment.id }),
  }).children(confirmDeleteId === comment.id ? 'Really delete?' : 'Delete')

const renderThreadCard = (h: Html.H<AppMessage>, slug: string, thread: ThreadGroup, model: AppModel) => {
  const { root, replies } = thread
  const resolved = root.status === 'resolved'
  const replying = model.replyToId === root.id
  const canJump = root.anchor !== 'post' && root.anchorText !== ''
  return h.div
    .class(`rounded-xl border border-border p-3 text-xs ${resolved ? 'bg-muted/20 opacity-75' : 'bg-card'}`)
    .children(
      h.div.class('flex items-center justify-between gap-2').children(
        h.div
          .class('flex items-center gap-1.5 min-w-0')
          .children(
            Avatar(h, root.author, 'sm'),
            h.span.class('font-semibold truncate').children(root.author),
            root.authorKind === 'agent' &&
              Badge(h, { variant: 'accent', class: 'h-4 px-1.5 text-[10px]' }).children('agent'),
            h.span.class('text-muted-foreground').children(relativeTime(root.createdAt)),
          ),
        Button(h, {
          variant: resolved ? 'outline' : 'secondary',
          size: 'xs',
          onPress: AppMessage.ClickedToggleThreadStatus({
            slug,
            commentId: root.id,
            status: resolved ? 'open' : 'resolved',
          }),
        }).children(resolved ? 'Reopen' : 'Resolve'),
      ),
      canJump &&
        h.button
          .attr('type', 'button')
          .class(
            'mt-1.5 block w-full text-left border-l-2 border-sky-500/50 pl-2 text-[11px] italic text-muted-foreground hover:text-foreground hover:border-sky-500 line-clamp-2 cursor-pointer transition-colors',
          )
          .on('click', () => AppMessage.ClickedFocusAnchor({ anchor: root.anchor }))
          .children(`↗ ${root.anchorText}`),
      renderCommentBody(h, root.body, 'text-sm text-foreground'),
      replies.length > 0 &&
        h.div
          .class('mt-2.5 flex flex-col gap-2 border-l border-border pl-2.5')
          .children(
            ...replies.map((reply) =>
              h.div
                .class('flex flex-col gap-0.5')
                .children(
                  h.div
                    .class('flex items-center justify-between gap-1.5')
                    .children(
                      h.div
                        .class('flex items-center gap-1.5 min-w-0')
                        .children(
                          h.span.class('font-semibold text-foreground truncate').children(reply.author),
                          reply.authorKind === 'agent' &&
                            Badge(h, { variant: 'accent', class: 'h-4 px-1 text-[10px]' }).children('agent'),
                          h.span.class('text-muted-foreground').children(relativeTime(reply.createdAt)),
                        ),
                      renderDeleteAction(h, slug, reply, model.confirmDeleteCommentId),
                    ),
                  renderCommentBody(h, reply.body, 'text-xs text-foreground/85'),
                ),
            ),
          ),
      h.div.class('mt-2 flex items-center justify-between gap-2').children(
        h.div.class('flex items-center gap-1').children(
          Button(h, {
            variant: replying ? 'secondary' : 'ghost',
            size: 'xs',
            onPress: AppMessage.SelectedReplyTo({ id: replying ? null : root.id }),
          }).children(replying ? 'Replying…' : 'Reply'),
          renderDeleteAction(h, slug, root, model.confirmDeleteCommentId),
        ),
        resolved &&
          root.statusBy !== null &&
          h.span.class('text-[11px] text-muted-foreground').children(`Resolved by ${root.statusBy}`),
      ),
    )
}

const renderAnchorFilterBar = (h: Html.H<AppMessage>, model: AppModel, totalThreads: number) =>
  model.selectedAnchor !== null &&
  h.div
    .class('flex items-center justify-between gap-2 border-b border-border bg-sky-500/8 px-3.5 py-2 text-xs')
    .children(
      h.button
        .attr('type', 'button')
        .class('min-w-0 flex-1 truncate text-left text-sky-700 dark:text-sky-300 hover:underline cursor-pointer')
        .on('click', () => AppMessage.ClickedFocusAnchor({ anchor: model.selectedAnchor?.anchor ?? '' }))
        .children(`Pinned: “${model.selectedAnchor.anchorText.slice(0, 80)}”`),
      Button(h, { variant: 'ghost', size: 'xs', onPress: AppMessage.ClearedSelectedAnchor() }).children(
        totalThreads > 0 ? `All (${totalThreads})` : 'Clear',
      ),
    )

const renderThreadsBody = (
  h: Html.H<AppMessage>,
  slug: string,
  threads: ReadonlyArray<ThreadGroup>,
  model: AppModel,
) => {
  const openThreads = threads.filter((t) => t.root.status === 'open')
  const resolvedThreads = threads.filter((t) => t.root.status !== 'open')
  if (threads.length === 0) {
    const emptyText =
      model.selectedAnchor !== null
        ? 'No comments on this section yet. Write one below.'
        : 'No comments yet. Write one below, or click any heading, quote, or diagram node inside the page.'
    return h.p.class('py-8 text-center text-xs text-muted-foreground').children(emptyText)
  }
  return h.div.class('flex flex-col gap-2.5').children(
    ...openThreads.map((thread) => renderThreadCard(h, slug, thread, model)),
    resolvedThreads.length > 0 &&
      Button(h, {
        variant: 'ghost',
        size: 'xs',
        class: 'self-start text-muted-foreground',
        onPress: AppMessage.ToggledShowResolvedComments(),
      }).children(
        model.showResolvedComments
          ? `Hide ${resolvedThreads.length} resolved`
          : `Show ${resolvedThreads.length} resolved`,
      ),
    ...(model.showResolvedComments ? resolvedThreads.map((thread) => renderThreadCard(h, slug, thread, model)) : []),
  )
}

const renderCommentComposer = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div
    .class('border-t border-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col gap-2 bg-card/50')
    .children(
      model.replyToId !== null &&
        h.div
          .class('flex items-center justify-between text-[11px] text-muted-foreground')
          .children(
            h.span.children('Replying to thread'),
            Button(h, { variant: 'ghost', size: 'xs', onPress: AppMessage.SelectedReplyTo({ id: null }) }).children(
              'Cancel reply',
            ),
          ),
      model.replyToId === null &&
        model.selectedAnchor !== null &&
        h.div
          .class('flex items-center justify-between gap-2 text-[11px] text-muted-foreground')
          .children(
            h.span.class('truncate').children(`Commenting on: “${model.selectedAnchor.anchorText.slice(0, 60)}”`),
            Button(h, { variant: 'ghost', size: 'xs', onPress: AppMessage.ClearedSelectedAnchor() }).children('✕'),
          ),
      model.commentAttachment !== null &&
        h.div
          .class('relative overflow-hidden rounded-lg border border-border bg-muted/30 p-1.5')
          .children(
            h.img
              .attr('src', model.commentAttachment.previewDataUrl)
              .attr('alt', 'Annotated screenshot preview')
              .class('max-h-32 w-full rounded object-contain bg-background'),
            h.div
              .class('mt-1 flex items-center justify-between text-[11px] text-muted-foreground')
              .children(
                h.span.children('📸 Annotated screenshot attached'),
                Button(h, { variant: 'ghost', size: 'xs', onPress: AppMessage.RemovedCommentAttachment() }).children(
                  'Remove',
                ),
              ),
          ),
      TextArea(h, {
        id: 'crit-comment-input',
        value: model.commentDraft,
        rows: 3,
        class: 'text-base sm:text-sm',
        placeholder:
          model.replyToId !== null
            ? 'Write or dictate a reply…'
            : model.selectedAnchor !== null
              ? 'Comment on this section…'
              : 'Draw on page, dictate, or type a comment…',
        onInput: (value) => AppMessage.ChangedCommentDraft({ value }),
      }),
      h.div.class('flex items-center justify-between gap-1.5').children(
        h.div.class('flex items-center gap-1').children(
          Button(h, {
            variant: model.voiceListening ? 'destructive' : 'outline',
            size: 'xs',
            class: 'h-8 sm:h-6 px-2.5 sm:px-2',
            onPress: AppMessage.ClickedToggleVoice(),
          }).children(model.voiceListening ? '● Stop' : '🎙 Voice'),
          Button(h, {
            variant: 'ghost',
            size: 'xs',
            class: 'h-8 sm:h-6 px-2',
            onPress: AppMessage.ToggledVoiceLang(),
          }).children(model.voiceLang === 'sl-SI' ? 'SL' : 'EN'),
        ),
        Button(h, {
          variant: 'default',
          size: 'sm',
          class: 'h-9 sm:h-7 px-3.5 sm:px-2.5',
          props: {
            disabled: model.busy || (model.commentDraft.trim() === '' && model.commentAttachment === null),
          },
          onPress: AppMessage.SubmittedComment(),
        }).children(model.replyToId === null ? 'Post comment' : 'Post reply'),
      ),
    )

const renderCommentsDrawer = (h: Html.H<AppMessage>, slug: string, model: AppModel) => {
  if (!model.commentsOpen) return false
  const allThreads = groupComments(model.activeComments)
  const visible =
    model.selectedAnchor === null
      ? allThreads
      : allThreads.filter((t) => t.root.anchor === model.selectedAnchor?.anchor)
  const openTotal = allThreads.filter((t) => t.root.status === 'open').length
  return h.aside
    .class(
      'fixed inset-x-0 bottom-0 top-12 z-30 flex w-full shrink-0 flex-col border-t border-border bg-background md:static md:inset-auto md:z-auto md:w-96 md:border-t-0 md:border-l',
    )
    .children(
      h.div
        .class('flex items-center justify-between border-b border-border px-3.5 py-2.5')
        .children(
          h.span.class('text-sm font-semibold').children(`Comments (${openTotal} open / ${allThreads.length})`),
          Button(h, { variant: 'ghost', size: 'icon-xs', onPress: AppMessage.ToggledCommentsDrawer() }).children('✕'),
        ),
      renderAnchorFilterBar(h, model, allThreads.length),
      h.div
        .class('flex-1 overflow-y-auto p-3 flex flex-col gap-2.5')
        .children(renderThreadsBody(h, slug, visible, model)),
      renderCommentComposer(h, model),
    )
}

const actorLabelOf = (item: FeedItemView | undefined): string => {
  if (item === undefined) return ''
  if (item.authorAgent !== '' && item.authorOwner !== '') return `${item.authorAgent} via ${item.authorOwner}`
  return item.authorAgent || item.authorOwner
}

const renderTopBarActions = (h: Html.H<AppMessage>, slug: string, openCount: number, model: AppModel) =>
  h.div.class('flex items-center gap-1 sm:gap-1.5 shrink-0').children(
    Button(h, {
      variant: model.reviewMode ? 'destructive' : 'outline',
      size: 'sm',
      class: 'hidden sm:inline-flex',
      title: model.reviewMode
        ? 'Stop review mode & microphone (hold Shift anywhere on page to draw)'
        : 'Start review mode: turn on mic & enable Hold Shift to draw',
      onPress: AppMessage.ClickedToggleReviewMode(),
    }).children(model.reviewMode ? (model.voiceListening ? '● Stop · Hold ⇧' : '■ Stop · Hold ⇧') : '▶ Start'),
    Button(h, {
      variant: model.scrawlOpen ? 'destructive' : 'outline',
      size: 'sm',
      class: 'sm:hidden px-2',
      onPress: AppMessage.ToggledScrawl(),
    }).children(model.scrawlOpen ? '✓ Done' : '✏️ Draw'),
    Button(h, {
      variant: 'outline',
      size: 'sm',
      class: 'hidden sm:inline-flex',
      onPress: AppMessage.ClickedCopyHandoff({ slug }),
    }).children('Copy for agent'),
    Button(h, {
      variant: model.shareOpen ? 'secondary' : 'outline',
      size: 'sm',
      class: 'px-2 sm:px-2.5',
      onPress: AppMessage.ToggledSharePanel(),
    }).children('Share'),
    Button(h, {
      variant: model.commentsOpen ? 'secondary' : 'outline',
      size: 'sm',
      class: 'px-2 sm:px-2.5',
      onPress: AppMessage.ToggledCommentsDrawer(),
    }).children(
      openCount > 0 ? `💬 ${openCount}` : h.span.class('sm:hidden').children('💬'),
      openCount === 0 && h.span.class('hidden sm:inline').children('Comments'),
    ),
    h.a
      .attr('href', `/_crit/raw/${encodeURIComponent(slug)}/`)
      .attr('target', '_blank')
      .attr('rel', 'noreferrer')
      .attr('title', 'Open raw standalone page')
      .class(
        'hidden sm:inline-flex h-7 items-center rounded-md border border-border px-2 sm:px-2.5 text-xs font-medium hover:bg-muted',
      )
      .children(h.span.class('hidden md:inline').children('Standalone '), '↗'),
  )

const renderViewerTopBar = (h: Html.H<AppMessage>, slug: string, item: FeedItemView | undefined, model: AppModel) => {
  const title = item?.title ?? slug
  const actor = actorLabelOf(item)
  const openCount = item?.openComments ?? 0
  return h.header
    .class('flex items-center justify-between gap-2 border-b border-border bg-card px-2.5 sm:px-3 py-2')
    .children(
      h.div.class('flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1').children(
        LinkButton(h, {
          href: '/',
          variant: 'ghost',
          size: 'sm',
          class: 'px-2',
          onPlainClick: AppMessage.ClosedPost(),
        }).children(h.span.class('sm:hidden').children('←'), h.span.class('hidden sm:inline').children('← Feed')),
        h.div
          .class('min-w-0 flex-1 flex items-center gap-x-2')
          .children(
            h.span.class('truncate text-sm font-semibold text-foreground').children(title),
            actor !== '' && h.span.class('hidden md:inline truncate text-xs text-muted-foreground').children(actor),
            item !== undefined &&
              Badge(h, { variant: 'outline', class: 'hidden sm:inline-flex h-4 px-1.5 text-[10px]' }).children(
                `v${item.version}`,
              ),
          ),
      ),
      renderTopBarActions(h, slug, openCount, model),
    )
}

const renderViewerChainBar = (h: Html.H<AppMessage>, item: FeedItemView | undefined) =>
  item !== undefined &&
  (item.refs.length > 0 || item.referencedBy.length > 0) &&
  h.div.class('flex flex-wrap items-center gap-1.5 border-b border-border/70 bg-muted/20 px-4 py-1.5 text-xs').children(
    ...item.refs.map((ref) =>
      LinkButton(h, {
        href: `/${encodeURIComponent(ref)}/`,
        variant: 'outline',
        size: 'xs',
        onPlainClick: AppMessage.OpenedPost({ slug: ref, openComments: false }),
      }).children(`↳ Builds on ${ref}`),
    ),
    ...item.referencedBy.map((child) =>
      LinkButton(h, {
        href: `/${encodeURIComponent(child)}/`,
        variant: 'secondary',
        size: 'xs',
        onPlainClick: AppMessage.OpenedPost({ slug: child, openComments: false }),
      }).children(`↪ Follow-up: ${child}`),
    ),
  )

export const renderViewerShell = (h: Html.H<AppMessage>, slug: string, model: AppModel) => {
  const item = activeItemOf(model)
  const title = item?.title ?? slug
  return h.div.class('flex h-full flex-col bg-background').children(
    renderViewerTopBar(h, slug, item, model),
    item !== undefined && renderSharePanel(h, item, model),
    renderViewerChainBar(h, item),
    h.div.class('flex min-h-0 flex-1 flex-col md:flex-row').children(
      h.iframe
        .attr('id', 'crit-viewer-frame')
        .attr('name', 'crit-viewer-frame')
        .attr('src', `/_crit/raw/${encodeURIComponent(slug)}/`)
        .attr('title', title)
        .attr('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups')
        .class('h-full w-full flex-1 border-0 bg-background'),
      renderCommentsDrawer(h, slug, model),
    ),
  )
}
