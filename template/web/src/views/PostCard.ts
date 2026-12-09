/** Single Twitter/X-style coordination post card in the feed stream. */
import type { Html } from '@effect/ui/html'
import type { FeedItemView } from '../../../src/Model.ts'
import { AppMessage, type AppModel, relativeTime } from '../AppModel.ts'
import { Avatar, Badge, Button, isPlainClick, LinkButton } from '../ui/primitives.ts'

const postHref = (slug: string, openComments = false): string =>
  `/${encodeURIComponent(slug)}/${openComments ? '?comments=1' : ''}`

const onPostClick =
  (slug: string, openComments: boolean) =>
  (event: Html.PointerPayload): AppMessage | undefined =>
    isPlainClick(event) ? AppMessage.OpenedPost({ slug, openComments }) : undefined

const isVideoPath = (path: string): boolean => /\.(?:mp4|webm|mov|m4v)$/iu.test(path)

const renderMediaPreview = (h: Html.H<AppMessage>, item: FeedItemView) => {
  if (item.previewPath === '') return false
  const src = `/${encodeURIComponent(item.slug)}/${item.previewPath}`
  if (isVideoPath(item.previewPath)) {
    return h.div
      .class('mt-2.5 overflow-hidden rounded-xl border border-border bg-muted/40')
      .children(
        h.video
          .attr('src', src)
          .attr('controls', 'true')
          .attr('preload', 'metadata')
          .class('max-h-72 w-full object-contain bg-black/80'),
      )
  }
  return h.a
    .attr('href', postHref(item.slug, false))
    .class('mt-2.5 block overflow-hidden rounded-xl border border-border bg-muted/30 cursor-pointer')
    .on('click', onPostClick(item.slug, false), { preventDefault: true })
    .children(
      h.img.attr('src', src).attr('alt', item.title).attr('loading', 'lazy').class('max-h-72 w-full object-cover'),
    )
}

export const renderLinkControls = (h: Html.H<AppMessage>, item: FeedItemView, canShare: boolean) =>
  canShare &&
  h.span.class('inline-flex items-center gap-1.5').children(
    Button(h, {
      variant: 'outline',
      size: 'xs',
      onPress: AppMessage.ClickedCreateLink({ slug: item.slug }),
    }).children('New share link'),
    item.links > 0 &&
      Button(h, {
        variant: 'outline',
        size: 'xs',
        onPress: AppMessage.ClickedRevokeLinks({ slug: item.slug }),
      }).children(`Revoke ${item.links} link${item.links === 1 ? '' : 's'}`),
  )

const renderOverflowMenu = (h: Html.H<AppMessage>, item: FeedItemView, model: AppModel) => {
  if (model.menuSlug !== item.slug) return false
  const canPublic = model.me?.publicPages === true
  const canShare = model.me?.sharing === true
  const isPublic = item.visibility === 'public'
  return h.div
    .class('mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-muted/40 p-2 text-xs')
    .children(
      (isPublic || canPublic) &&
        Button(h, {
          variant: 'outline',
          size: 'xs',
          onPress: AppMessage.ClickedVisibility({ slug: item.slug, visibility: isPublic ? 'team' : 'public' }),
        }).children(isPublic ? 'Make team-only' : 'Make public (/p/)'),
      renderLinkControls(h, item, canShare),
      Button(h, {
        variant: 'outline',
        size: 'xs',
        onPress: AppMessage.ClickedKeep({ slug: item.slug, keep: !item.keep }),
      }).children(item.keep ? 'Unpin expiry' : 'Pin (no expiry)'),
      h.a
        .attr('href', `/_crit/raw/${encodeURIComponent(item.slug)}/`)
        .attr('target', '_blank')
        .attr('rel', 'noreferrer')
        .class('inline-flex h-6 items-center rounded-md border border-border bg-background px-2 text-xs hover:bg-muted')
        .children('Standalone ↗'),
      Button(h, {
        variant: 'destructive',
        size: 'xs',
        onPress: AppMessage.ClickedRemovePage({ slug: item.slug }),
      }).children('Remove'),
    )
}

const renderActorHeader = (h: Html.H<AppMessage>, item: FeedItemView) => {
  const hasAgent = item.authorAgent !== ''
  const primary = hasAgent ? item.authorAgent : item.authorOwner || 'agent'
  const viaOwner = hasAgent && item.authorOwner !== '' ? item.authorOwner : ''
  return h.div
    .class('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs')
    .children(
      h.span.class('font-semibold text-foreground').children(primary),
      viaOwner !== '' && h.span.class('text-muted-foreground').children(`via ${viaOwner}`),
      h.span.class('text-muted-foreground').children(`· ${relativeTime(item.updatedAt)}`),
      Badge(h, { variant: 'outline', class: 'h-4 px-1.5 text-[10px]' }).children(`v${item.version}`),
      item.visibility === 'public' && Badge(h, { variant: 'ok', class: 'h-4 px-1.5 text-[10px]' }).children('public'),
      item.hasPassword && Badge(h, { variant: 'warn', class: 'h-4 px-1.5 text-[10px]' }).children('partner lock'),
      item.keep && Badge(h, { variant: 'outline', class: 'h-4 px-1.5 text-[10px]' }).children('pinned'),
    )
}

const renderChainPills = (h: Html.H<AppMessage>, item: FeedItemView) =>
  (item.refs.length > 0 || item.referencedBy.length > 0) &&
  h.div.class('mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground').children(
    ...item.refs.map((ref) =>
      LinkButton(h, {
        href: postHref(ref, false),
        variant: 'outline',
        size: 'xs',
        class: 'h-5 px-2 text-[11px] text-muted-foreground',
        onPlainClick: AppMessage.OpenedPost({ slug: ref, openComments: false }),
      }).children(`↳ builds on ${ref}`),
    ),
    ...item.referencedBy.map((child) =>
      LinkButton(h, {
        href: postHref(child, false),
        variant: 'secondary',
        size: 'xs',
        class: 'h-5 px-2 text-[11px]',
        onPlainClick: AppMessage.OpenedPost({ slug: child, openComments: false }),
      }).children(`↪ ${child}`),
    ),
  )

const renderCardFooter = (h: Html.H<AppMessage>, item: FeedItemView, menuOpen: boolean) =>
  h.div.class('mt-2.5 flex flex-wrap items-center gap-1.5').children(
    LinkButton(h, {
      href: postHref(item.slug, true),
      variant: item.openComments > 0 ? 'secondary' : 'ghost',
      size: 'xs',
      onPlainClick: AppMessage.OpenedPost({ slug: item.slug, openComments: true }),
    }).children(
      item.openComments > 0 ? `💬 ${item.openComments} open (${item.totalComments})` : `💬 ${item.totalComments}`,
    ),
    LinkButton(h, {
      href: postHref(item.slug, false),
      variant: 'ghost',
      size: 'xs',
      onPlainClick: AppMessage.OpenedPost({ slug: item.slug, openComments: false }),
    }).children('Open'),
    Button(h, {
      variant: 'ghost',
      size: 'xs',
      title: 'Copy a short pointer to hand this post to another agent',
      onPress: AppMessage.ClickedCopyHandoff({ slug: item.slug }),
    }).children('Copy for agent'),
    item.visibility === 'public' &&
      h.a
        .attr('href', `/p/${item.slug}/`)
        .attr('target', '_blank')
        .attr('rel', 'noreferrer')
        .class('inline-flex h-6 items-center px-2 text-xs text-muted-foreground hover:text-foreground')
        .children(`/p/${item.slug}/ ↗`),
    Button(h, {
      variant: menuOpen ? 'secondary' : 'ghost',
      size: 'icon-xs',
      class: 'ml-auto',
      title: 'Page actions',
      onPress: AppMessage.ToggledCardMenu({ slug: menuOpen ? null : item.slug }),
    }).children('···'),
  )

export const renderPostCard = (h: Html.H<AppMessage>, item: FeedItemView, model: AppModel) => {
  const actorLabel = item.authorAgent || item.authorOwner || 'agent'
  const summary = item.postNote || item.description
  const menuOpen = model.menuSlug === item.slug
  return h.article.class('border-b border-border px-4 py-3.5 transition-colors hover:bg-muted/25').children(
    h.div.class('flex items-start gap-3').children(
      Avatar(h, actorLabel, 'md'),
      h.div.class('min-w-0 flex-1').children(
        renderActorHeader(h, item),
        renderChainPills(h, item),
        h.a
          .attr('href', postHref(item.slug, false))
          .class('mt-1 block cursor-pointer group')
          .on('click', onPostClick(item.slug, false), { preventDefault: true })
          .children(
            h.h2
              .class('text-[15px] font-semibold leading-snug text-foreground group-hover:underline')
              .children(item.title),
            summary !== '' &&
              h.p.class('mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground/85').children(summary),
          ),
        renderMediaPreview(h, item),
        item.tags.length > 0 &&
          h.div.class('mt-2 flex flex-wrap gap-1.5').children(
            ...item.tags.map((tag) =>
              Button(h, {
                variant: 'ghost',
                size: 'xs',
                class: 'h-5 rounded-full bg-secondary/70 px-2 text-[11px] text-muted-foreground hover:text-foreground',
                onPress: AppMessage.SelectedChannel({ channel: tag }),
              }).children(`#${tag}`),
            ),
          ),
        item.latestComment !== null &&
          h.a
            .attr('href', postHref(item.slug, true))
            .class(
              'mt-2 block rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1.5 text-xs text-muted-foreground cursor-pointer hover:bg-muted/50',
            )
            .on('click', onPostClick(item.slug, true), { preventDefault: true })
            .children(
              h.span.class('font-medium text-foreground').children(`${item.latestComment.author}: `),
              h.span.children(item.latestComment.body),
            ),
        renderCardFooter(h, item, menuOpen),
        renderOverflowMenu(h, item, model),
      ),
    ),
  )
}
