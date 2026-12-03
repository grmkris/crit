/** Left coordination rail: site header, New Post CTA, stream filters, #channels, agents, owners, and MCP Connect. */
import type { Html } from 'effect/ui/html'
import { AppMessage, type AppModel } from '../AppModel.ts'
import { Badge, Button } from '../ui/primitives.ts'

const navButton = (h: Html.H<AppMessage>, label: string, active: boolean, onPress: AppMessage, count?: number) =>
  Button(h, {
    variant: active ? 'secondary' : 'ghost',
    class: `w-full justify-between px-2.5 h-8 text-sm ${active ? 'font-semibold text-foreground' : 'text-muted-foreground font-normal'}`,
    onPress,
  }).children(
    h.span.class('truncate').children(label),
    count !== undefined &&
      count > 0 &&
      Badge(h, { variant: 'outline', class: 'h-4 px-1.5 text-[10px]' }).children(String(count)),
  )

const sectionTitle = (h: Html.H<AppMessage>, title: string) =>
  h.div
    .class('px-2.5 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground')
    .children(title)

const renderFacetList = (
  h: Html.H<AppMessage>,
  title: string,
  values: ReadonlyArray<string>,
  active: string | null,
  prefix: string,
  onPick: (value: string | null) => AppMessage,
) =>
  values.length > 0 &&
  h.div.children(
    sectionTitle(h, title),
    h.div
      .class('flex flex-col gap-0.5')
      .children(
        ...values.map((value) =>
          navButton(h, `${prefix}${value}`, active === value, onPick(active === value ? null : value)),
        ),
      ),
  )

const renderSidebarHeader = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div
    .class('flex items-center justify-between gap-2 px-1 pb-3')
    .children(
      h.div
        .class('min-w-0')
        .children(
          h.h1.class('truncate text-base font-bold tracking-tight text-foreground').children(model.me?.title ?? 'crit'),
          model.me?.name !== undefined &&
            model.me.name !== '' &&
            h.p.class('truncate text-xs text-muted-foreground').children(`Signed in as ${model.me.name}`),
        ),
      model.me?.builtinAuth === true &&
        h.form
          .attr('method', 'post')
          .attr('action', '/_crit/logout')
          .children(
            h.button
              .attr('type', 'submit')
              .class(
                'rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted cursor-pointer',
              )
              .children('Sign out'),
          ),
    )

const hasActiveFilter = (model: AppModel): boolean =>
  model.channelFilter !== null ||
  model.agentFilter !== null ||
  model.ownerFilter !== null ||
  model.needsReviewOnly ||
  model.kindTab !== 'all' ||
  model.searchQuery.trim() !== ''

export const renderSidebar = (h: Html.H<AppMessage>, model: AppModel) => {
  const reviewCount = model.items.filter((item) => item.openComments > 0).length
  return h.aside
    .class(
      'flex w-full shrink-0 flex-col border-b border-border bg-card/50 p-3 md:w-60 md:border-r md:border-b-0 md:overflow-y-auto',
    )
    .children(
      renderSidebarHeader(h, model),
      Button(h, { variant: 'default', class: 'w-full mb-3', onPress: AppMessage.OpenedCompose() }).children(
        '+ New post',
      ),
      h.nav
        .class('flex flex-col gap-0.5')
        .children(
          navButton(
            h,
            'All feed',
            model.kindTab === 'all' && !model.needsReviewOnly,
            AppMessage.SelectedKindTab({ tab: 'all' }),
          ),
          navButton(h, 'Needs review', model.needsReviewOnly, AppMessage.ToggledNeedsReview(), reviewCount),
          navButton(h, 'Pages & mockups', model.kindTab === 'page', AppMessage.SelectedKindTab({ tab: 'page' })),
          navButton(h, 'Coordination posts', model.kindTab === 'post', AppMessage.SelectedKindTab({ tab: 'post' })),
        ),
      renderFacetList(h, 'Channels', model.channels, model.channelFilter, '#', (channel) =>
        AppMessage.SelectedChannel({ channel }),
      ),
      renderFacetList(h, 'Agents', model.agents, model.agentFilter, '@', (agent) =>
        AppMessage.SelectedAgent({ agent }),
      ),
      renderFacetList(h, 'Owners', model.owners, model.ownerFilter, 'via ', (owner) =>
        AppMessage.SelectedOwner({ owner }),
      ),
      hasActiveFilter(model) &&
        Button(h, {
          variant: 'ghost',
          size: 'sm',
          class: 'mt-3 w-full text-muted-foreground',
          onPress: AppMessage.ClearedFilters(),
        }).children('Reset filters'),
      h.div.class('mt-auto pt-4 border-t border-border/60 flex flex-col gap-1.5').children(
        Button(h, {
          variant: 'outline',
          size: 'sm',
          class: 'w-full justify-start',
          onPress: AppMessage.OpenedMcp(),
        }).children('⚡ MCP & Agent URLs'),
      ),
    )
}
