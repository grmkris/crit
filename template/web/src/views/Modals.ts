/**
 * Coordination modals:
 * - New Post Dialog (humans can post directly to the feed)
 * - Share Link Created Dialog (one-time copyable URL)
 * - MCP Connect & Per-Agent Endpoints Dialog (`mysi` Gateway Code Mode, direct `.mcp.json`, CLI, and token management)
 */
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { AppMessage, type AppModel, type MintedAgent } from '../AppModel.ts'
import { Badge, Button, TextInput } from '../ui/primitives.ts'

export const modalBackdrop = (
  h: Html.H<AppMessage>,
  onClose: AppMessage,
  title: string,
  subtitle: string,
  body: View.Input<AppMessage>,
) =>
  h.div
    .class('fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs')
    .children(
      h.div
        .class(
          'w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-xl',
        )
        .children(
          h.div
            .class('flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-3.5')
            .children(
              h.div.children(
                h.h2.class('text-base font-semibold text-foreground').children(title),
                h.p.class('mt-0.5 text-xs text-muted-foreground').children(subtitle),
              ),
              Button(h, { variant: 'ghost', size: 'icon-xs', onPress: onClose }).children('✕'),
            ),
          h.div.class('p-4 sm:p-5').children(body),
        ),
    )

export const renderShareLinkModal = (h: Html.H<AppMessage>, model: AppModel) => {
  const created = model.createdLink
  if (created === null) return false
  return modalBackdrop(
    h,
    AppMessage.DismissedCreatedLink(),
    `Share link for ${created.slug}`,
    created.link.expiresAt === null
      ? 'Works without signing in until revoked. Shown once — copy before closing.'
      : `Works without signing in until ${created.link.expiresAt.slice(0, 10)}. Shown once.`,
    h.div.class('flex flex-col gap-3').children(
      h.pre
        .class('overflow-x-auto rounded-lg border border-border bg-muted/50 p-3 text-xs font-mono')
        .children(created.link.url),
      h.div.class('flex items-center justify-between gap-2').children(
        h.span.class('text-xs text-muted-foreground font-mono').children(`Link ID: ${created.link.id}`),
        h.div.class('flex gap-2').children(
          Button(h, {
            variant: 'default',
            onPress: AppMessage.ClickedCopyText({ text: created.link.url, label: 'Share link copied.' }),
          }).children('Copy link'),
          Button(h, { variant: 'outline', onPress: AppMessage.DismissedCreatedLink() }).children('Done'),
        ),
      ),
    ),
  )
}

const mcpSnippetFor = (tab: AppModel['mcpTab'], origin: string, minted: MintedAgent | null): string => {
  const url = minted?.agent.mcpUrl ?? `${origin}/mcp/<agent-slug>`
  const token = minted?.token ?? '<minted-agent-token>'
  if (tab === 'mysi') {
    return [
      `# mysi Gateway → Connections → Add a service (HTTPS URL)`,
      `URL:    ${url}`,
      `Auth:   API Key / Authorization header`,
      `Header: Authorization`,
      `Value:  Bearer ${token}`,
      ``,
      `# Mark these 4 tools read-only in pin review for Code Mode (code_query):`,
      `#   feed_read, page_read, pages_list, comments_read`,
    ].join('\n')
  }
  if (tab === 'direct') {
    const key = minted?.agent.agentSlug ?? 'crit'
    return JSON.stringify(
      {
        mcpServers: {
          [`crit-${key}`]: {
            type: 'http',
            url,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    )
  }
  return [`CRIT_URL=${origin}`, `CRIT_PUBLISH_TOKEN=${token}`].join('\n')
}

const renderMintForm = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div.class('rounded-lg border border-border bg-muted/30 p-3 flex flex-col gap-2.5').children(
    h.div.class('text-xs font-semibold text-foreground').children('Mint a per-agent endpoint'),
    h.div.class('grid grid-cols-1 gap-2 sm:grid-cols-3').children(
      TextInput(h, {
        value: model.newAgentSlug,
        placeholder: 'slug (e.g. codex)',
        onInput: (value) => AppMessage.ChangedAgentField({ field: 'slug', value }),
      }),
      TextInput(h, {
        value: model.newAgentName,
        placeholder: 'display name (optional)',
        onInput: (value) => AppMessage.ChangedAgentField({ field: 'name', value }),
      }),
      TextInput(h, {
        value: model.newAgentOwner,
        placeholder: `owner (${model.me?.name ?? 'Kris'})`,
        onInput: (value) => AppMessage.ChangedAgentField({ field: 'owner', value }),
      }),
    ),
    h.div.class('flex justify-end').children(
      Button(h, {
        variant: 'default',
        size: 'sm',
        props: { disabled: model.busy || model.newAgentSlug.trim() === '' },
        onPress: AppMessage.SubmittedMintToken(),
      }).children('Mint /mcp/<agent> token'),
    ),
  )

const renderSnippetBox = (h: Html.H<AppMessage>, model: AppModel, snippet: string) =>
  h.div.class('flex flex-col gap-2').children(
    h.div.class('flex flex-wrap items-center justify-between gap-2').children(
      h.div.class('flex flex-wrap gap-1').children(
        Button(h, {
          variant: model.mcpTab === 'mysi' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedMcpTab({ tab: 'mysi' }),
        }).children('mysi Gateway (Code Mode)'),
        Button(h, {
          variant: model.mcpTab === 'direct' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedMcpTab({ tab: 'direct' }),
        }).children('Direct .mcp.json'),
        Button(h, {
          variant: model.mcpTab === 'cli' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedMcpTab({ tab: 'cli' }),
        }).children('CLI (.local/crit.env)'),
      ),
      Button(h, {
        variant: 'outline',
        size: 'xs',
        onPress: AppMessage.ClickedCopyText({ text: snippet, label: 'Config snippet copied.' }),
      }).children('Copy'),
    ),
    h.pre
      .class('overflow-x-auto rounded-lg border border-border bg-muted/50 p-3 text-[11px] font-mono leading-relaxed')
      .children(snippet),
  )

const renderTokenList = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div.class('flex flex-col gap-2').children(
    h.div.class('text-xs font-semibold text-foreground').children(`Active agent endpoints (${model.tokens.length})`),
    model.tokens.length === 0
      ? h.p.class('text-xs text-muted-foreground').children('No per-agent tokens minted yet.')
      : h.div.class('flex flex-col gap-1.5').children(
          ...model.tokens.map((tok) =>
            h.div
              .class(
                'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs',
              )
              .children(
                h.div
                  .class('min-w-0 flex flex-col gap-0.5')
                  .children(
                    h.div
                      .class('flex items-center gap-1.5')
                      .children(
                        h.span.class('font-semibold').children(tok.agentName),
                        tok.ownerName !== '' && h.span.class('text-muted-foreground').children(`via ${tok.ownerName}`),
                        Badge(h, { variant: 'outline', class: 'h-4 px-1.5 text-[10px]' }).children(
                          `/mcp/${tok.agentSlug}`,
                        ),
                      ),
                    h.span.class('text-[11px] text-muted-foreground font-mono truncate').children(tok.mcpUrl),
                  ),
                h.div.class('flex items-center gap-1.5').children(
                  Button(h, {
                    variant: 'ghost',
                    size: 'xs',
                    onPress: AppMessage.ClickedCopyText({ text: tok.mcpUrl, label: 'MCP URL copied.' }),
                  }).children('Copy URL'),
                  Button(h, {
                    variant: 'destructive',
                    size: 'xs',
                    onPress: AppMessage.ClickedRevokeToken({ id: tok.id }),
                  }).children('Revoke'),
                ),
              ),
          ),
        ),
  )

export const renderMcpModal = (h: Html.H<AppMessage>, model: AppModel) => {
  if (!model.mcpOpen) return false
  const origin = model.me?.origin ?? (typeof window === 'undefined' ? '' : window.location.origin)
  const snippet = mcpSnippetFor(model.mcpTab, origin, model.mintedAgent)
  return modalBackdrop(
    h,
    AppMessage.ClosedMcp(),
    'Per-Agent MCP URLs & mysi Code Mode',
    'Give each agent its own /mcp/<agent> URL and scoped token so clients never collide and attribution (<agent> via <owner>) is verified.',
    h.div
      .class('flex flex-col gap-4')
      .children(
        renderMintForm(h, model),
        model.mintedAgent !== null &&
          h.div
            .class('rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs flex flex-col gap-1.5')
            .children(
              h.div
                .class('font-semibold text-emerald-700 dark:text-emerald-300')
                .children(
                  `Minted ${model.mintedAgent.agent.agentName} (${model.mintedAgent.agent.mcpUrl}) — copy token now:`,
                ),
              h.code.class('break-all font-mono text-[11px]').children(model.mintedAgent.token),
            ),
        renderSnippetBox(h, model, snippet),
        renderTokenList(h, model),
      ),
  )
}
