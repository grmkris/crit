/** Top-filtered crit coordination feed: sticky header, stream tabs, facet filter pills, and post stream. */
import type { Html } from 'effect/ui/html'
import { AppMessage, type AppModel, hasActiveFilters } from '../AppModel.ts'
import { Badge, Button, TextInput } from '../ui/primitives.ts'
import { renderPostCard } from './PostCard.ts'

export const renderFeedbackBanner = (h: Html.H<AppMessage>, model: AppModel) =>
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

const renderBrand = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div.class('flex items-center gap-2 min-w-0').children(
    h.button
      .attr('type', 'button')
      .class('truncate text-base font-bold tracking-tight text-foreground hover:opacity-80 cursor-pointer')
      .on('click', () => AppMessage.ClearedFilters())
      .children(model.me?.title ?? 'crit'),
    model.me?.name !== undefined &&
      model.me.name !== '' &&
      h.span.class('hidden sm:inline text-xs text-muted-foreground truncate').children(model.me.name),
    model.me?.builtinAuth === true &&
      h.form
        .attr('method', 'post')
        .attr('action', '/_crit/logout')
        .children(
          h.button
            .attr('type', 'submit')
            .class(
              'rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted cursor-pointer',
            )
            .children('Sign out'),
        ),
  )

const streamTab = (h: Html.H<AppMessage>, label: string, active: boolean, onPress: AppMessage) =>
  h.button
    .attr('type', 'button')
    .class(
      `h-9 px-3 text-xs font-medium border-b-2 -mb-px transition-colors cursor-pointer whitespace-nowrap ${
        active
          ? 'border-foreground text-foreground font-semibold'
          : 'border-transparent text-muted-foreground hover:text-foreground hover:border-border'
      }`,
    )
    .on('click', () => onPress)
    .children(label)

const filterPill = (
  h: Html.H<AppMessage>,
  label: string,
  active: boolean,
  onPress: AppMessage,
  activeTone = 'bg-foreground text-background border-foreground',
) =>
  h.button
    .attr('type', 'button')
    .class(
      `inline-flex h-6 items-center rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
        active ? activeTone : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
      }`,
    )
    .on('click', () => onPress)
    .children(label)

const renderFacetRow = (h: Html.H<AppMessage>, model: AppModel) => {
  const hasChannels = model.channels.length > 0
  const hasAgents = model.agents.length > 0
  const hasOwners = model.owners.length > 0
  if (!hasChannels && !hasAgents && !hasOwners) return false
  return h.div
    .class('border-t border-border/50 bg-muted/15')
    .children(
      h.div
        .class('mx-auto flex max-w-3xl flex-wrap items-center gap-1.5 px-4 py-2')
        .children(
          ...model.channels.map((ch) =>
            filterPill(
              h,
              `#${ch}`,
              model.channelFilter === ch,
              AppMessage.SelectedChannel({ channel: model.channelFilter === ch ? null : ch }),
            ),
          ),
          hasChannels && (hasAgents || hasOwners) && h.span.class('mx-0.5 h-3.5 w-px bg-border'),
          ...model.agents.map((ag) =>
            filterPill(
              h,
              `@${ag}`,
              model.agentFilter === ag,
              AppMessage.SelectedAgent({ agent: model.agentFilter === ag ? null : ag }),
              'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40',
            ),
          ),
          hasAgents && hasOwners && h.span.class('mx-0.5 h-3.5 w-px bg-border'),
          ...model.owners.map((owner) =>
            filterPill(
              h,
              `via ${owner}`,
              model.ownerFilter === owner,
              AppMessage.SelectedOwner({ owner: model.ownerFilter === owner ? null : owner }),
            ),
          ),
        ),
    )
}

const renderTopBar = (h: Html.H<AppMessage>, model: AppModel) => {
  const reviewCount = model.items.filter((item) => item.openComments > 0).length
  const filtered = hasActiveFilters(model)
  return h.header.class('sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur-sm').children(
    h.div.class('mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-2.5').children(
      renderBrand(h, model),
      h.div.class('flex flex-1 items-center justify-end gap-1.5 min-w-[220px]').children(
        TextInput(h, {
          id: 'feed-search',
          value: model.searchQuery,
          placeholder: 'Search… (/)',
          class: 'h-7 max-w-[220px] text-xs',
          onInput: (value) => AppMessage.ChangedSearch({ value }),
        }),
        Button(h, {
          variant: 'ghost',
          size: 'sm',
          title: 'Refresh feed',
          onPress: AppMessage.ClickedRefresh(),
        }).children('↻'),
        Button(h, { variant: 'outline', size: 'sm', onPress: AppMessage.OpenedMcp() }).children('⚡ MCP'),
        Button(h, { variant: 'default', size: 'sm', onPress: AppMessage.OpenedCompose() }).children('+ New post'),
      ),
    ),
    h.div.class('border-t border-border/50').children(
      h.div.class('mx-auto flex max-w-3xl items-center justify-between gap-2 px-4').children(
        h.nav
          .class('flex items-center gap-0.5 overflow-x-auto')
          .children(
            streamTab(h, 'All', model.kindTab === 'all', AppMessage.SelectedKindTab({ tab: 'all' })),
            streamTab(h, 'Pages', model.kindTab === 'page', AppMessage.SelectedKindTab({ tab: 'page' })),
            streamTab(h, 'Posts', model.kindTab === 'post', AppMessage.SelectedKindTab({ tab: 'post' })),
          ),
        h.div.class('flex items-center gap-1.5 py-1').children(
          h.button
            .attr('type', 'button')
            .class(
              `inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                model.needsReviewOnly
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
              }`,
            )
            .on('click', () => AppMessage.ToggledNeedsReview())
            .children(
              'Needs review',
              reviewCount > 0 &&
                Badge(h, {
                  variant: model.needsReviewOnly ? 'warn' : 'outline',
                  class: 'h-4 px-1.5 text-[10px]',
                }).children(String(reviewCount)),
            ),
          filtered &&
            Button(h, {
              variant: 'ghost',
              size: 'xs',
              class: 'text-muted-foreground',
              onPress: AppMessage.ClearedFilters(),
            }).children('Reset'),
        ),
      ),
    ),
    renderFacetRow(h, model),
  )
}

const renderEmptyFeed = (h: Html.H<AppMessage>, model: AppModel) => {
  const filtered = hasActiveFilters(model)
  return h.div
    .class('px-6 py-16 text-center flex flex-col items-center gap-3')
    .children(
      h.p.class('text-sm font-medium text-foreground').children(filtered ? 'No matching posts.' : 'No posts yet.'),
      h.p
        .class('max-w-sm text-xs text-muted-foreground')
        .children(
          filtered
            ? 'No posts match the current filters.'
            : (model.me?.lead ?? 'Agents publish posts and pages here. Click New post or connect an agent via MCP.'),
        ),
      h.div
        .class('flex gap-2')
        .children(
          filtered &&
            Button(h, { variant: 'outline', size: 'sm', onPress: AppMessage.ClearedFilters() }).children(
              'Reset filters',
            ),
          Button(h, { variant: 'default', size: 'sm', onPress: AppMessage.OpenedCompose() }).children('+ New post'),
          !filtered &&
            Button(h, { variant: 'outline', size: 'sm', onPress: AppMessage.OpenedMcp() }).children('⚡ MCP Connect'),
        ),
    )
}

export const renderFeedMain = (h: Html.H<AppMessage>, model: AppModel) =>
  h.main
    .class('min-w-0 flex-1 overflow-y-auto')
    .children(
      renderTopBar(h, model),
      h.div
        .class('mx-auto max-w-3xl')
        .children(
          model.loading && model.items.length === 0
            ? h.p.class('py-16 text-center text-sm text-muted-foreground').children('Loading feed…')
            : model.items.length === 0
              ? renderEmptyFeed(h, model)
              : h.div.children(...model.items.map((item) => renderPostCard(h, item, model))),
        ),
    )
