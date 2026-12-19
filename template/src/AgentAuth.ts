/**
 * Per-agent bearer tokens (`agent_tokens`) and authorization for `/api/*`, `/mcp`, and `/mcp/<agent>`.
 * Every minted agent gets its own URL (`/mcp/<agent-slug>`) and a scoped token tied to `{ agent, owner }`,
 * so attribution (`codex via Kris`) is verified server-side and agents never collide on a shared MCP URL.
 */
import { Effect, Option, Schema } from 'effect'
import insertAgentToken from '../sql/auth/insert_agent_token.sql'
import listAgentTokensSql from '../sql/auth/list_agent_tokens.sql'
import readAgentTokenByHash from '../sql/auth/read_agent_token_by_hash.sql'
import revokeAgentTokenSql from '../sql/auth/revoke_agent_token.sql'
import touchAgentToken from '../sql/auth/touch_agent_token.sql'
import { nameOf } from './Comments.ts'
import { randomId, randomToken, secretEqual, tokenHash } from './Crypto.ts'
import { type Env, hasTeam, teamEmailsOf } from './Env.ts'
import { attempt, refuse } from './Http.ts'
import { AgentScope, type AgentTokenView, type McpScope } from './Model.ts'
import { verifyOAuthBearer } from './OAuth.ts'
import { nowIso } from './Time.ts'

const ALL_AGENT_SCOPES: ReadonlyArray<AgentScope> = ['read', 'post', 'comment', 'publish', 'share', 'admin']
const DEFAULT_AGENT_SCOPES: ReadonlyArray<AgentScope> = ['read', 'post', 'comment', 'publish']

export interface AgentPrincipal {
  readonly kind: 'master' | 'agent'
  readonly tokenId: string | null
  readonly agentSlug: string | undefined
  readonly agentName: string
  readonly ownerEmail: string
  readonly ownerName: string
  readonly scopes: ReadonlySet<AgentScope>
}

type TokenRow = NonNullable<Awaited<ReturnType<typeof readAgentTokenByHash.run>>>

const parseScopes = (raw: string): ReadonlyArray<AgentScope> =>
  raw
    .split(',')
    .map((part) => part.trim())
    .filter((part): part is AgentScope => Schema.is(AgentScope)(part))

const viewOfToken = (row: TokenRow, origin: string): AgentTokenView => ({
  id: row.id,
  agentSlug: row.agent_slug,
  agentName: row.agent_name,
  ownerEmail: row.owner_email,
  ownerName: row.owner_name,
  scopes: parseScopes(row.scopes),
  mcpUrl: `${origin}/mcp/${row.agent_slug}`,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
})

const tokenByHash = (db: D1Database, hash: string) =>
  attempt(() => readAgentTokenByHash.run(db, { token_hash: hash })).pipe(Effect.map(Option.fromNullishOr))

const touchToken = (db: D1Database, id: string, now: string) =>
  attempt(() => touchAgentToken.run(db, { id, last_used_at: now })).pipe(Effect.ignore)

const mapOAuthScopes = (scopes: ReadonlySet<McpScope>): ReadonlySet<AgentScope> => {
  const out = new Set<AgentScope>()
  if (scopes.has('crit:read')) out.add('read')
  if (scopes.has('crit:post')) {
    out.add('post')
    out.add('publish')
  }
  if (scopes.has('crit:comment')) out.add('comment')
  if (scopes.has('crit:admin')) {
    out.add('share')
    out.add('admin')
  }
  return out
}

const authorizeOAuthAgent = Effect.fn('crit.agentAuth.oauth')(function* (
  request: Request,
  env: Env,
  routeAgentSlug: string | undefined,
) {
  const oauth = yield* verifyOAuthBearer(request, env)
  if (oauth === undefined) return undefined
  const principal: AgentPrincipal = {
    kind: 'agent',
    tokenId: oauth.grantId,
    agentSlug: routeAgentSlug,
    agentName: oauth.agentName,
    ownerEmail: oauth.email,
    ownerName: nameOf(env, oauth.email),
    scopes: mapOAuthScopes(oauth.scopes),
  }
  return principal
})

/** Authorizes a bearer token on `/api/*`, `/mcp`, or `/mcp/<agentSlug>` (OAuth 2.1, per-agent token, or master token). */
export const authorizeAgent = Effect.fn('crit.agentAuth.authorize')(function* (
  request: Request,
  env: Env,
  routeAgentSlug?: string,
) {
  const given = /^Bearer\s+(\S+)$/u.exec(request.headers.get('authorization') ?? '')?.[1]
  if (given === undefined) return yield* refuse(401, 'unauthorized')
  const givenHash = yield* attempt(() => tokenHash(given))
  const master = env.PUBLISH_TOKEN ?? ''
  if (master !== '') {
    const masterHash = yield* attempt(() => tokenHash(master))
    if (yield* attempt(() => secretEqual(givenHash, masterHash))) {
      const principal: AgentPrincipal = {
        kind: 'master',
        tokenId: null,
        agentSlug: routeAgentSlug,
        agentName: routeAgentSlug ?? '',
        ownerEmail: '',
        ownerName: '',
        scopes: new Set(ALL_AGENT_SCOPES),
      }
      return principal
    }
  }
  const row = yield* tokenByHash(env.DB, givenHash)
  if (Option.isSome(row)) {
    const ownerEmail = row.value.owner_email.trim().toLowerCase()
    if (ownerEmail !== '' && hasTeam(env) && !teamEmailsOf(env).includes(ownerEmail)) {
      return yield* refuse(401, 'unauthorized')
    }
    if (routeAgentSlug !== undefined && row.value.agent_slug !== routeAgentSlug) {
      return yield* refuse(403, 'agent_mismatch', `Token belongs to /mcp/${row.value.agent_slug}`)
    }
    yield* touchToken(env.DB, row.value.id, yield* nowIso)
    const principal: AgentPrincipal = {
      kind: 'agent',
      tokenId: row.value.id,
      agentSlug: row.value.agent_slug,
      agentName: row.value.agent_name,
      ownerEmail: row.value.owner_email,
      ownerName: row.value.owner_name,
      scopes: new Set(parseScopes(row.value.scopes)),
    }
    return principal
  }
  const oauthPrincipal = yield* authorizeOAuthAgent(request, env, routeAgentSlug)
  if (oauthPrincipal !== undefined) return oauthPrincipal
  return yield* refuse(401, 'unauthorized')
})

export const requireScope = (principal: AgentPrincipal, scope: AgentScope) =>
  principal.scopes.has(scope) ? Effect.void : refuse(403, 'insufficient_scope', scope)

export interface MintTokenInput {
  readonly agentSlug: string
  readonly agentName: string
  readonly ownerEmail: string
  readonly ownerName?: string | undefined
  readonly scopes?: ReadonlyArray<AgentScope> | undefined
}

/** Mints a new per-agent bearer token (`crit_ag_...`); only its hash is stored in D1. */
export const mintAgentToken = Effect.fn('crit.agentAuth.mint')(function* (
  env: Env,
  origin: string,
  input: MintTokenInput,
) {
  const id = randomId()
  const rawToken = `crit_ag_${randomToken()}${randomToken()}`
  const hash = yield* attempt(() => tokenHash(rawToken))
  const scopes =
    input.scopes !== undefined && input.scopes.length > 0 ? [...new Set(input.scopes)] : [...DEFAULT_AGENT_SCOPES]
  const ownerEmail = input.ownerEmail.trim().toLowerCase()
  const ownerName = (input.ownerName?.trim() || (ownerEmail === '' ? '' : nameOf(env, ownerEmail))).slice(0, 60)
  const agentName = input.agentName.trim() || input.agentSlug
  const now = yield* nowIso
  yield* attempt(() =>
    insertAgentToken.run(env.DB, {
      id,
      agent_slug: input.agentSlug,
      agent_name: agentName,
      owner_email: ownerEmail,
      owner_name: ownerName,
      scopes: scopes.join(','),
      token_hash: hash,
      created_at: now,
    }),
  )
  const tokenView: AgentTokenView = {
    id,
    agentSlug: input.agentSlug,
    agentName,
    ownerEmail,
    ownerName,
    scopes,
    mcpUrl: `${origin}/mcp/${input.agentSlug}`,
    createdAt: now,
    lastUsedAt: null,
  }
  return { token: rawToken, agent: tokenView }
})

export const listAgentTokens = Effect.fn('crit.agentAuth.list')(function* (db: D1Database, origin: string) {
  const rows = yield* attempt(() => listAgentTokensSql.run(db))
  return rows.map((row) => viewOfToken(row, origin))
})

export const revokeAgentToken = Effect.fn('crit.agentAuth.revoke')(function* (db: D1Database, id: string) {
  const now = yield* nowIso
  const revoked = yield* attempt(() => revokeAgentTokenSql.run(db, { id, revoked_at: now }))
  return revoked !== null
})
