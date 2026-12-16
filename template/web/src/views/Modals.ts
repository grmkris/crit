/**
 * Coordination modals powered by `@effect/ui-kit` `Dialog`:
 * - Share Link Created Dialog (one-time copyable URL)
 * - Settings / MCP / Passkeys Dialog:
 *   - OAuth 2.1 MCP (zero-secret `.mcp.json` + connected OAuth grants with revoke)
 *   - Per-Agent URLs (`mysi` Gateway Code Mode + `/mcp/<agent>` Bearer tokens)
 *   - Passkeys (WebAuthn enrollment + management via `@yielded/auth`)
 */
import type { Html } from '@effect/ui/html'
import { AppMessage, type AppModel, type MintedAgent } from '../AppModel.ts'
import { Badge, Button, TextInput } from '../ui/primitives.ts'
import { renderModalDialog } from './ModalShell.ts'

export const renderShareLinkModal = (h: Html.H<AppMessage>, model: AppModel) => {
  const created = model.createdLink
  return renderModalDialog(h, {
    key: 'share-link-modal',
    open: created !== null,
    onClose: AppMessage.DismissedCreatedLink(),
    title: created === null ? 'Share link' : `Share link for ${created.slug}`,
    subtitle:
      created === null || created.link.expiresAt === null
        ? 'Works without signing in until revoked. Shown once — copy before closing.'
        : `Works without signing in until ${created.link.expiresAt.slice(0, 10)}. Shown once.`,
    content:
      created !== null &&
      h.div.class('flex flex-col gap-3').children(
        h.pre
          .class('overflow-x-auto rounded-lg border border-border bg-muted/50 p-3 text-xs font-mono')
          .children(created.link.url),
        h.div.class('flex flex-wrap items-center justify-between gap-2').children(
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
  })
}

const oauthSnippet = (origin: string): string =>
  JSON.stringify(
    {
      mcpServers: {
        crit: {
          type: 'http',
          url: `${origin}/mcp`,
        },
      },
    },
    null,
    2,
  )

const mysiSnippet = (origin: string, minted: MintedAgent | null): string => {
  const url = minted?.agent.mcpUrl ?? `${origin}/mcp/<agent-slug>`
  const token = minted?.token ?? '<minted-agent-token>'
  return [
    `# mysi Gateway → Connections → Add a service (HTTPS URL)`,
    `URL:    ${url}`,
    `Auth:   OAuth 2.1 (recommended) OR API Key header`,
    `Header: Authorization`,
    `Value:  Bearer ${token}`,
    ``,
    `# Read-only tools for Code Mode (code_query):`,
    `#   feed_read, page_read, pages_list, comments_read`,
  ].join('\n')
}

const renderCopyBlock = (h: Html.H<AppMessage>, title: string, snippet: string, label: string) =>
  h.div.class('flex flex-col gap-2').children(
    h.div.class('flex items-center justify-between gap-2').children(
      h.span.class('text-xs font-semibold text-foreground').children(title),
      Button(h, {
        variant: 'outline',
        size: 'xs',
        onPress: AppMessage.ClickedCopyText({ text: snippet, label }),
      }).children('Copy'),
    ),
    h.pre
      .class('overflow-x-auto rounded-lg border border-border bg-muted/50 p-3 text-[11px] font-mono leading-relaxed')
      .children(snippet),
  )

const renderOAuthTab = (h: Html.H<AppMessage>, model: AppModel, origin: string) => {
  const snippet = oauthSnippet(origin)
  return h.div.class('flex flex-col gap-4').children(
    renderCopyBlock(h, 'Zero-secret OAuth 2.1 `.mcp.json`', snippet, 'OAuth MCP config copied.'),
    h.div.class('flex flex-col gap-2').children(
      h.div.class('text-xs font-semibold text-foreground').children(`Connected OAuth apps (${model.grants.length})`),
      model.grants.length === 0
        ? h.p
            .class('text-xs text-muted-foreground')
            .children('No OAuth clients connected yet. Add the URL above to Claude Code, Codex, Cursor, or mysi.')
        : h.div.class('flex flex-col gap-1.5').children(
            ...model.grants.map((grant) =>
              h.div
                .class(
                  'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs',
                )
                .children(
                  h.div
                    .class('min-w-0 flex flex-col gap-0.5')
                    .children(
                      h.div
                        .class('flex flex-wrap items-center gap-1.5')
                        .children(
                          h.span.class('font-semibold text-foreground').children(grant.agentName || grant.clientName),
                          ...grant.scopes.map((scope) =>
                            Badge(h, { variant: 'outline', class: 'h-4 px-1.5 text-[10px]' }).children(scope),
                          ),
                        ),
                      h.span
                        .class('text-[11px] text-muted-foreground truncate')
                        .children(`${grant.subjectEmail} · expires ${grant.expiresAt.slice(0, 10)}`),
                    ),
                  Button(h, {
                    variant: 'destructive',
                    size: 'xs',
                    onPress: AppMessage.ClickedRevokeGrant({ grantId: grant.grantId }),
                  }).children('Revoke'),
                ),
            ),
          ),
    ),
  )
}

const renderAgentTokenRow = (h: Html.H<AppMessage>, tok: AppModel['tokens'][number]) =>
  h.div
    .class('flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs')
    .children(
      h.div
        .class('min-w-0 flex flex-col gap-0.5')
        .children(
          h.div
            .class('flex items-center gap-1.5')
            .children(
              h.span.class('font-semibold').children(tok.agentName),
              tok.ownerName !== '' && h.span.class('text-muted-foreground').children(`via ${tok.ownerName}`),
              Badge(h, { variant: 'outline', class: 'h-4 px-1.5 text-[10px]' }).children(`/mcp/${tok.agentSlug}`),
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
    )

const renderAgentUrlsTab = (h: Html.H<AppMessage>, model: AppModel, origin: string) => {
  const snippet = mysiSnippet(origin, model.mintedAgent)
  return h.div.class('flex flex-col gap-4').children(
    h.div.class('rounded-lg border border-border bg-muted/30 p-3 flex flex-col gap-2.5').children(
      h.div.class('text-xs font-semibold text-foreground').children('Mint a per-agent /mcp/<agent> endpoint'),
      h.div.class('grid grid-cols-1 gap-2 sm:grid-cols-3').children(
        TextInput(h, {
          value: model.newAgentSlug,
          placeholder: 'slug (e.g. codex)',
          onInput: (value) => AppMessage.ChangedAgentField({ field: 'slug', value }),
        }),
        TextInput(h, {
          value: model.newAgentName,
          placeholder: 'display name',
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
    ),
    model.mintedAgent !== null &&
      h.div
        .class('rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs flex flex-col gap-1.5')
        .children(
          h.div
            .class('font-semibold text-emerald-700 dark:text-emerald-300')
            .children(`Minted ${model.mintedAgent.agent.mcpUrl} — copy token now:`),
          h.code.class('break-all font-mono text-[11px]').children(model.mintedAgent.token),
        ),
    renderCopyBlock(h, 'mysi Gateway / Bearer config', snippet, 'Config snippet copied.'),
    h.div
      .class('flex flex-col gap-2')
      .children(
        h.div.class('text-xs font-semibold text-foreground').children(`Active agent URLs (${model.tokens.length})`),
        model.tokens.length === 0
          ? h.p.class('text-xs text-muted-foreground').children('No per-agent Bearer tokens minted yet.')
          : h.div.class('flex flex-col gap-1.5').children(...model.tokens.map((tok) => renderAgentTokenRow(h, tok))),
      ),
  )
}

const renderPasskeysTab = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div.class('flex flex-col gap-4').children(
    h.div.class('rounded-lg border border-border bg-muted/30 p-3 flex flex-col gap-2.5').children(
      h.div.class('text-xs font-semibold text-foreground').children('Enroll a new passkey'),
      h.div.class('flex flex-wrap items-center gap-2').children(
        TextInput(h, {
          value: model.newPasskeyName,
          placeholder: 'Device name (e.g. MacBook Touch ID)',
          class: 'flex-1 min-w-[180px]',
          onInput: (value) => AppMessage.ChangedPasskeyName({ value }),
        }),
        Button(h, {
          variant: 'default',
          size: 'sm',
          props: { disabled: model.busy },
          onPress: AppMessage.ClickedEnrollPasskey(),
        }).children('Add Passkey'),
      ),
    ),
    h.div.class('flex flex-col gap-2').children(
      h.div.class('text-xs font-semibold text-foreground').children(`Registered passkeys (${model.passkeys.length})`),
      model.passkeys.length === 0
        ? h.p
            .class('text-xs text-muted-foreground')
            .children('No passkeys enrolled yet. Add one for instant biometric sign-in.')
        : h.div.class('flex flex-col gap-1.5').children(
            ...model.passkeys.map((pk) =>
              h.div
                .class('flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs')
                .children(
                  h.div
                    .class('min-w-0 flex flex-col gap-0.5')
                    .children(
                      h.span.class('font-semibold text-foreground truncate').children(pk.name || 'Passkey'),
                      h.span
                        .class('text-[11px] text-muted-foreground')
                        .children(
                          `Added ${pk.createdAt.slice(0, 10)}${pk.lastUsedAt === null ? '' : ` · last used ${pk.lastUsedAt.slice(0, 10)}`}`,
                        ),
                    ),
                  Button(h, {
                    variant: 'destructive',
                    size: 'xs',
                    onPress: AppMessage.ClickedRemovePasskey({ credentialId: pk.credentialId }),
                  }).children('Remove'),
                ),
            ),
          ),
    ),
  )

export const renderMcpModal = (h: Html.H<AppMessage>, model: AppModel) => {
  const origin = model.me?.origin ?? (typeof window === 'undefined' ? '' : window.location.origin)
  return renderModalDialog(h, {
    key: 'mcp-settings-modal',
    open: model.mcpOpen,
    onClose: AppMessage.ClosedMcp(),
    title: 'MCP, Agent URLs & Passkeys',
    subtitle: 'Connect agents via OAuth 2.1 or per-agent /mcp/<agent> URLs, and manage your WebAuthn passkeys.',
    content: h.div.class('flex flex-col gap-4').children(
      h.div.class('flex flex-wrap gap-1 border-b border-border pb-2.5').children(
        Button(h, {
          variant: model.mcpTab === 'oauth' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedMcpTab({ tab: 'oauth' }),
        }).children(`OAuth 2.1 MCP (${model.grants.length})`),
        Button(h, {
          variant: model.mcpTab === 'mysi' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedMcpTab({ tab: 'mysi' }),
        }).children(`Agent URLs (${model.tokens.length})`),
        Button(h, {
          variant: model.mcpTab === 'passkeys' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedMcpTab({ tab: 'passkeys' }),
        }).children(`Passkeys (${model.passkeys.length})`),
      ),
      model.error !== null &&
        model.error.trim() !== '' &&
        h.div
          .class(
            'flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive',
          )
          .children(
            h.span.children(model.error),
            Button(h, { variant: 'ghost', size: 'icon-xs', onPress: AppMessage.ClearedFeedback() }).children('✕'),
          ),
      model.mcpTab === 'oauth'
        ? renderOAuthTab(h, model, origin)
        : model.mcpTab === 'mysi'
          ? renderAgentUrlsTab(h, model, origin)
          : renderPasskeysTab(h, model),
    ),
  })
}
