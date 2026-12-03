/**
 * Click-to-expand Viewer Shell (`/?post=<slug>`): wraps the standalone page (`/<slug>/`) in a full-height same-origin
 * iframe with a slim coordination top bar, Share/Visibility popover, and slide-over Comments Drawer.
 */
import type { Html } from 'effect/ui/html'
import type { CommentView } from '../../../src/CommentModel.ts'
import type { FeedItemView } from '../../../src/Model.ts'
import { activeItemOf, AppMessage, type AppModel, relativeTime } from '../AppModel.ts'
import { Avatar, Badge, Button, TextArea, TextInput } from '../ui/primitives.ts'
import { renderLinkControls } from './PostCard.ts'

const renderSharePanel = (h: Html.H<AppMessage>, item: FeedItemView, model: AppModel) => {
  if (!model.shareOpen) return false
  const isPublic = item.visibility === 'public'
  const canPublic = model.me?.publicPages === true
  const canShare = model.me?.sharing === true
  const builtin = model.me?.builtinAuth === true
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
    builtin &&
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

const renderThreadCard = (h: Html.H<AppMessage>, slug: string, thread: ThreadGroup, replying: boolean) => {
  const { root, replies } = thread
  const resolved = root.status === 'resolved'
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
      root.anchorText !== '' &&
        h.p
          .class('mt-1.5 border-l-2 border-border pl-2 text-[11px] italic text-muted-foreground line-clamp-2')
          .children(root.anchorText),
      h.p.class('mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground').children(root.body),
      replies.length > 0 &&
        h.div
          .class('mt-2.5 flex flex-col gap-2 border-l border-border pl-2.5')
          .children(
            ...replies.map((reply) =>
              h.div
                .class('flex flex-col gap-0.5')
                .children(
                  h.div
                    .class('flex items-center gap-1.5')
                    .children(
                      h.span.class('font-semibold text-foreground').children(reply.author),
                      reply.authorKind === 'agent' &&
                        Badge(h, { variant: 'accent', class: 'h-4 px-1 text-[10px]' }).children('agent'),
                      h.span.class('text-muted-foreground').children(relativeTime(reply.createdAt)),
                    ),
                  h.p.class('whitespace-pre-wrap text-xs text-foreground/85').children(reply.body),
                ),
            ),
          ),
      h.div.class('mt-2 flex items-center justify-between').children(
        Button(h, {
          variant: replying ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedReplyTo({ id: replying ? null : root.id }),
        }).children(replying ? 'Replying…' : 'Reply'),
        resolved &&
          root.statusBy !== null &&
          h.span.class('text-[11px] text-muted-foreground').children(`Resolved by ${root.statusBy}`),
      ),
    )
}

const renderCommentsDrawer = (h: Html.H<AppMessage>, slug: string, model: AppModel) => {
  if (!model.commentsOpen) return false
  const threads = groupComments(model.activeComments)
  return h.aside
    .class('flex w-full shrink-0 flex-col border-t border-border bg-background md:w-96 md:border-t-0 md:border-l')
    .children(
      h.div
        .class('flex items-center justify-between border-b border-border px-3.5 py-2.5')
        .children(
          h.span.class('text-sm font-semibold').children(`Comments (${threads.length})`),
          Button(h, { variant: 'ghost', size: 'icon-xs', onPress: AppMessage.ToggledCommentsDrawer() }).children('✕'),
        ),
      h.div
        .class('flex-1 overflow-y-auto p-3 flex flex-col gap-2.5')
        .children(
          threads.length === 0
            ? h.p
                .class('py-8 text-center text-xs text-muted-foreground')
                .children('No comments yet. Comment here or click any block inside the page.')
            : h.div
                .class('flex flex-col gap-2.5')
                .children(
                  ...threads.map((thread) => renderThreadCard(h, slug, thread, model.replyToId === thread.root.id)),
                ),
        ),
      h.div.class('border-t border-border p-3 flex flex-col gap-2 bg-card/50').children(
        model.replyToId !== null &&
          h.div
            .class('flex items-center justify-between text-[11px] text-muted-foreground')
            .children(
              h.span.children('Replying to thread'),
              Button(h, { variant: 'ghost', size: 'xs', onPress: AppMessage.SelectedReplyTo({ id: null }) }).children(
                'Cancel reply',
              ),
            ),
        TextArea(h, {
          value: model.commentDraft,
          rows: 3,
          placeholder: model.replyToId === null ? 'Add a comment or @mention an agent…' : 'Write a reply…',
          onInput: (value) => AppMessage.ChangedCommentDraft({ value }),
        }),
        h.div.class('flex justify-end').children(
          Button(h, {
            variant: 'default',
            size: 'sm',
            props: { disabled: model.busy || model.commentDraft.trim() === '' },
            onPress: AppMessage.SubmittedComment(),
          }).children(model.replyToId === null ? 'Post comment' : 'Post reply'),
        ),
      ),
    )
}

const renderViewerTopBar = (h: Html.H<AppMessage>, slug: string, item: FeedItemView | undefined, model: AppModel) => {
  const title = item?.title ?? slug
  const actor =
    item === undefined
      ? ''
      : item.authorAgent !== '' && item.authorOwner !== ''
        ? `${item.authorAgent} via ${item.authorOwner}`
        : item.authorAgent || item.authorOwner
  const openCount = item?.openComments ?? 0
  return h.header.class('flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2').children(
    Button(h, { variant: 'ghost', size: 'sm', onPress: AppMessage.ClosedPost() }).children('← Feed'),
    h.div
      .class('min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5')
      .children(
        h.span.class('truncate text-sm font-semibold text-foreground').children(title),
        actor !== '' && h.span.class('text-xs text-muted-foreground').children(actor),
        item !== undefined &&
          Badge(h, { variant: 'outline', class: 'h-4 px-1.5 text-[10px]' }).children(`v${item.version}`),
      ),
    h.div.class('flex flex-wrap items-center gap-1.5').children(
      Button(h, { variant: 'outline', size: 'sm', onPress: AppMessage.ClickedCopyHandoff({ slug }) }).children(
        'Copy for agent',
      ),
      Button(h, {
        variant: model.shareOpen ? 'secondary' : 'outline',
        size: 'sm',
        onPress: AppMessage.ToggledSharePanel(),
      }).children('Share'),
      Button(h, {
        variant: model.commentsOpen ? 'secondary' : 'outline',
        size: 'sm',
        onPress: AppMessage.ToggledCommentsDrawer(),
      }).children(openCount > 0 ? `Comments (${openCount} open)` : 'Comments'),
      h.a
        .attr('href', `/${slug}/`)
        .attr('target', '_blank')
        .attr('rel', 'noreferrer')
        .class('inline-flex h-7 items-center rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted')
        .children('Standalone ↗'),
    ),
  )
}

const renderViewerChainBar = (h: Html.H<AppMessage>, item: FeedItemView | undefined) =>
  item !== undefined &&
  (item.refs.length > 0 || item.referencedBy.length > 0) &&
  h.div.class('flex flex-wrap items-center gap-1.5 border-b border-border/70 bg-muted/20 px-4 py-1.5 text-xs').children(
    ...item.refs.map((ref) =>
      Button(h, {
        variant: 'outline',
        size: 'xs',
        onPress: AppMessage.OpenedPost({ slug: ref, openComments: false }),
      }).children(`↳ Builds on ${ref}`),
    ),
    ...item.referencedBy.map((child) =>
      Button(h, {
        variant: 'secondary',
        size: 'xs',
        onPress: AppMessage.OpenedPost({ slug: child, openComments: false }),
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
        .attr('src', `/${encodeURIComponent(slug)}/`)
        .attr('title', title)
        .class('h-full w-full flex-1 border-0 bg-background'),
      renderCommentsDrawer(h, slug, model),
    ),
  )
}
