/** Main center column of the crit coordination feed: feedback banner, sticky search bar, and post stream. */
import type { Html } from 'effect/ui/html'
import { AppMessage, type AppModel, hasActiveFilters } from '../AppModel.ts'
import { Button, TextInput } from '../ui/primitives.ts'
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
      renderFeedHeader(h, model),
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
