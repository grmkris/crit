/** Main feed column: mobile top bar, sticky search + top filter pills (`Needs review`, `@agent`, `via owner`), and post stream. */
import type { Html } from '@effect/ui/html'
import { AppMessage, type AppModel, hasActiveFilters } from '../AppModel.ts'
import { Badge, Button, TextInput } from '../ui/primitives.ts'
import { critRichSchemaOf } from '../ui/richQuery/critRichSchema.ts'
import { RichQueryElement } from '../ui/richQuery/richQueryTag.ts'
import { renderPostCard } from './PostCard.ts'

export const renderFeedbackBanner = (h: Html.H<AppMessage>, model: AppModel) => {
  const text = (model.error ?? model.toast ?? '').trim()
  if (text === '') return false
  return h.div
    .class(
      model.error !== null
        ? 'flex items-center justify-between border-b border-destructive/25 bg-destructive/10 px-4 py-2 text-xs font-medium text-destructive'
        : 'flex items-center justify-between border-b border-emerald-500/25 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300',
    )
    .children(
      h.span.children(text),
      Button(h, { variant: 'ghost', size: 'icon-xs', onPress: AppMessage.ClearedFeedback() }).children('✕'),
    )
}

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
      `inline-flex h-7 sm:h-6 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs sm:text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
        active ? activeTone : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
      }`,
    )
    .on('click', () => onPress)
    .children(label)

const renderMobileHeader = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div.class('flex md:hidden items-center justify-between gap-2 border-b border-border/60 px-3 py-2').children(
    h.div.class('flex items-center gap-2 min-w-0').children(
      Button(h, {
        variant: 'ghost',
        size: 'sm',
        class: 'px-2 text-base leading-none',
        title: 'Channels',
        onPress: AppMessage.ToggledMobileNav(),
      }).children('☰'),
      h.button
        .attr('type', 'button')
        .class('truncate text-sm font-bold tracking-tight text-foreground cursor-pointer')
        .on('click', () => AppMessage.ToggledMobileNav())
        .children(model.channelFilter !== null ? `#${model.channelFilter}` : (model.me?.title ?? 'crit')),
    ),
    h.div.class('flex items-center gap-1.5 shrink-0').children(
      Button(h, {
        variant: 'ghost',
        size: 'icon-xs',
        title: model.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
        onPress: AppMessage.ToggledTheme(),
      }).children(model.theme === 'dark' ? '☀' : '☾'),
      Button(h, { variant: 'default', size: 'sm', onPress: AppMessage.OpenedCompose() }).children('+ Post'),
    ),
  )

const renderFilterStrip = (h: Html.H<AppMessage>, model: AppModel) => {
  const reviewCount = model.items.filter((item) => item.openComments > 0).length
  const filtered = hasActiveFilters(model)
  const hasAgents = model.agents.length > 0
  const hasOwners = model.owners.length > 0
  return h.div.class('border-t border-border/50 bg-muted/15').children(
    h.div.class('mx-auto flex max-w-3xl items-center gap-1.5 overflow-x-auto px-3 sm:px-4 py-2').children(
      h.button
        .attr('type', 'button')
        .class(
          `inline-flex h-7 sm:h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs sm:text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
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
      (hasAgents || hasOwners) && h.span.class('mx-0.5 h-3.5 w-px shrink-0 bg-border'),
      ...model.agents.map((ag) =>
        filterPill(
          h,
          `@${ag}`,
          model.agentFilter === ag,
          AppMessage.SelectedAgent({ agent: model.agentFilter === ag ? null : ag }),
          'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40',
        ),
      ),
      hasAgents && hasOwners && h.span.class('mx-0.5 h-3.5 w-px shrink-0 bg-border'),
      ...model.owners.map((owner) =>
        filterPill(
          h,
          `via ${owner}`,
          model.ownerFilter === owner,
          AppMessage.SelectedOwner({ owner: model.ownerFilter === owner ? null : owner }),
        ),
      ),
      model.channelFilter !== null &&
        filterPill(
          h,
          `#${model.channelFilter} ✕`,
          true,
          AppMessage.SelectedChannel({ channel: null }),
          'md:hidden bg-secondary text-secondary-foreground border-border',
        ),
      filtered &&
        Button(h, {
          variant: 'ghost',
          size: 'xs',
          class: 'ml-auto shrink-0 text-muted-foreground',
          onPress: AppMessage.ClearedFilters(),
        }).children('Reset'),
    ),
  )
}

const renderTopBar = (h: Html.H<AppMessage>, model: AppModel) =>
  h.header.class('sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur-sm').children(
    renderMobileHeader(h, model),
    h.div.class('mx-auto flex max-w-3xl items-center gap-2 px-3 sm:px-4 py-2').children(
      RichQueryElement(h)
        .prop('value', model.searchQuery)
        .prop('placeholder', 'Search posts or type channel: agent: owner: is:review…')
        .prop('schema', critRichSchemaOf(model))
        .prop('hintKeys', 'Filters · Tab or Enter to complete')
        .prop('hintValues', '{key}: suggestions')
        .on('querychange', (ev) => AppMessage.ChangedSearch({ value: ev.value }))
        .on('querysubmit', AppMessage.SubmittedSearch())
        .children(
          TextInput(h, {
            id: 'feed-search',
            value: model.searchQuery,
            placeholder: 'Search posts or type channel: agent: owner: is:review…',
            class: 'h-9 sm:h-8 flex-1 text-base sm:text-sm',
            onInput: (value) => AppMessage.ChangedSearch({ value }),
          }),
        ),
      Button(h, {
        variant: 'ghost',
        size: 'sm',
        title: 'Refresh feed',
        onPress: AppMessage.ClickedRefresh(),
      }).children('↻'),
    ),
    renderFilterStrip(h, model),
  )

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
            : (model.me?.lead ?? 'Agents publish posts here. Click New post or connect an agent via MCP.'),
        ),
      h.div
        .class('flex flex-wrap justify-center gap-2')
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
        .class('mx-auto max-w-3xl pb-8')
        .children(
          model.loading && model.items.length === 0
            ? h.p.class('py-16 text-center text-sm text-muted-foreground').children('Loading feed…')
            : model.items.length === 0
              ? renderEmptyFeed(h, model)
              : h.div.children(...model.items.map((item) => renderPostCard(h, item, model))),
        ),
    )
