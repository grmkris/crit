/** Left channels rail on desktop (`md+`) and slide-over channels drawer on mobile (`< md`). */
import type { Html } from '@effect/ui/html'
import { AppMessage, type AppModel } from '../AppModel.ts'
import { Button } from '../ui/primitives.ts'

const channelButton = (h: Html.H<AppMessage>, label: string, active: boolean, onPress: AppMessage) =>
  Button(h, {
    variant: active ? 'secondary' : 'ghost',
    class: `w-full justify-start px-2.5 h-9 md:h-8 text-sm ${
      active ? 'font-semibold text-foreground' : 'font-normal text-muted-foreground'
    }`,
    onPress,
  }).children(h.span.class('truncate').children(label))

const renderRailBody = (h: Html.H<AppMessage>, model: AppModel, showClose: boolean) =>
  h.div.class('flex h-full flex-col p-3').children(
    h.div.class('flex items-center justify-between gap-2 px-1 pb-3').children(
      h.button
        .attr('type', 'button')
        .class('min-w-0 text-left cursor-pointer hover:opacity-80')
        .on('click', () => AppMessage.ClearedFilters())
        .children(
          h.h1.class('truncate text-base font-bold tracking-tight text-foreground').children(model.me?.title ?? 'crit'),
          model.me?.name !== undefined &&
            model.me.name !== '' &&
            h.p.class('truncate text-xs text-muted-foreground').children(model.me.name),
        ),
      h.div.class('flex items-center gap-1.5').children(
        model.me?.teamAuth === true &&
          Button(h, {
            variant: 'outline',
            size: 'xs',
            class: 'text-[11px] text-muted-foreground',
            onPress: AppMessage.ClickedLogout(),
          }).children('Sign out'),
        showClose &&
          Button(h, { variant: 'ghost', size: 'icon-xs', onPress: AppMessage.ClosedMobileNav() }).children('✕'),
      ),
    ),
    Button(h, { variant: 'default', class: 'w-full mb-3', onPress: AppMessage.OpenedCompose() }).children('+ New post'),
    h.div
      .class('px-2.5 pt-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground')
      .children('Channels'),
    h.nav
      .class('flex-1 overflow-y-auto flex flex-col gap-0.5')
      .children(
        channelButton(h, 'All posts', model.channelFilter === null, AppMessage.SelectedChannel({ channel: null })),
        ...model.channels.map((ch) =>
          channelButton(
            h,
            `#${ch}`,
            model.channelFilter === ch,
            AppMessage.SelectedChannel({ channel: model.channelFilter === ch ? null : ch }),
          ),
        ),
      ),
    h.div.class('mt-3 pt-3 border-t border-border/60 flex flex-col gap-1.5').children(
      Button(h, {
        variant: 'ghost',
        size: 'sm',
        class: 'w-full justify-start text-muted-foreground hover:text-foreground',
        onPress: AppMessage.ToggledTheme(),
      }).children(model.theme === 'dark' ? '☀ Light mode' : '☾ Dark mode'),
      Button(h, {
        variant: 'outline',
        size: 'sm',
        class: 'w-full justify-start',
        onPress: AppMessage.OpenedMcp(),
      }).children('⚡ MCP & Passkeys'),
    ),
  )

/** Persistent desktop channels rail. */
export const renderChannelRail = (h: Html.H<AppMessage>, model: AppModel) =>
  h.aside
    .class('hidden md:flex md:w-56 shrink-0 flex-col border-r border-border bg-card/40 overflow-y-auto')
    .children(renderRailBody(h, model, false))

/** Mobile slide-over channels drawer triggered by the top-left menu button. */
export const renderMobileChannelDrawer = (h: Html.H<AppMessage>, model: AppModel) => {
  if (!model.mobileNavOpen) return false
  return h.div.class('fixed inset-0 z-40 flex md:hidden').children(
    h.div.class('fixed inset-0 bg-black/50 backdrop-blur-xs').on('click', () => AppMessage.ClosedMobileNav()),
    h.aside
      .class('relative z-10 flex w-72 max-w-[82vw] flex-col border-r border-border bg-background shadow-2xl')
      .children(renderRailBody(h, model, true)),
  )
}
