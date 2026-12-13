/**
 * Shared per-page key/value JSON state in D1 so interactive team pages (inline copy editors, feedback forms,
 * checklists) persist across devices and are directly readable by agents via HTTP API, CLI (`bun run state <slug>`),
 * and MCP (`page_state_read`).
 */
import { Effect, Option, Schema } from 'effect'
import { type AgentPrincipal, requireScope } from './AgentAuth.ts'
import { formatActor } from './Board.ts'
import type { Env } from './Env.ts'
import { attempt, bodyOf, guardHeaders, json, mustDecode, refuse } from './Http.ts'
import { pageOf } from './Store.ts'
import { nowIso } from './Time.ts'

export const StateKey = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_.:-]{0,79}$/u))

const StatePutRequest = Schema.Struct({
  value: Schema.Unknown,
})

const StateRow = Schema.Struct({
  state_key: Schema.String,
  value_json: Schema.String,
  updated_by: Schema.String,
  updated_at: Schema.String,
})

const decodePut = Schema.decodeUnknownOption(StatePutRequest)
const decodeRows = mustDecode(Schema.decodeUnknownOption(Schema.Array(StateRow)), 'page_state rows')

const MAX_VALUE_BYTES = 256 * 1024
const encoder = new TextEncoder()

interface PageStateEntry {
  readonly value: unknown
  readonly updatedBy: string
  readonly updatedAt: string
}

type PageStateMap = Readonly<Record<string, PageStateEntry>>

const parseStoredJson = (raw: string): unknown => {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed
  } catch {
    return raw
  }
}

const stateEntriesOf = Effect.fn('crit.state.list')(function* (db: Env['DB'], slug: string) {
  const result = yield* attempt(() =>
    db
      .prepare('SELECT state_key, value_json, updated_by, updated_at FROM page_state WHERE slug = ? ORDER BY state_key')
      .bind(slug)
      .all(),
  )
  const rows = yield* decodeRows(result.results)
  const entries: Record<string, PageStateEntry> = {}
  for (const row of rows) {
    entries[row.state_key] = {
      value: parseStoredJson(row.value_json),
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    }
  }
  const readonlyEntries: PageStateMap = entries
  return readonlyEntries
})

const putStateEntry = Effect.fn('crit.state.put')(function* (
  db: Env['DB'],
  input: {
    readonly slug: string
    readonly key: string
    readonly value: unknown
    readonly updatedBy: string
    readonly updatedAt: string
  },
) {
  const serialized = JSON.stringify(input.value)
  if (serialized === undefined) return yield* refuse(400, 'invalid_state_value')
  if (encoder.encode(serialized).byteLength > MAX_VALUE_BYTES) {
    return yield* refuse(413, 'state_value_too_large', `State value exceeds ${MAX_VALUE_BYTES} bytes.`)
  }
  yield* attempt(() =>
    db
      .prepare(
        `INSERT INTO page_state (slug, state_key, value_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(slug, state_key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .bind(input.slug, input.key, serialized, input.updatedBy, input.updatedAt)
      .run(),
  )
  return {
    slug: input.slug,
    key: input.key,
    value: input.value,
    updatedBy: input.updatedBy,
    updatedAt: input.updatedAt,
  }
})

const deleteStateEntry = Effect.fn('crit.state.delete')(function* (db: Env['DB'], slug: string, key: string) {
  yield* attempt(() => db.prepare('DELETE FROM page_state WHERE slug = ? AND state_key = ?').bind(slug, key).run())
})

/** Extracts the suffix after `_crit/state` (`''` for root, `'key'` for `/_crit/state/key`), or `undefined`. */
export const stateRest = (path: string | undefined): string | undefined => {
  if (path === undefined) return undefined
  if (path === '_crit/state' || path === '_crit/state/') return ''
  if (path.startsWith('_crit/state/')) return path.slice('_crit/state/'.length)
  return undefined
}

export const formatStateMarkdown = (slug: string, entries: PageStateMap): string => {
  const keys = Object.keys(entries)
  if (keys.length === 0) return `# State: ${slug}\n\nNo saved page state yet.\n`
  const parts = [`# State: ${slug}`, '']
  for (const key of keys) {
    const entry = entries[key]
    if (entry === undefined) continue
    parts.push(`## ${key}`)
    parts.push(`Updated by **${entry.updatedBy}** at \`${entry.updatedAt}\``)
    parts.push('')
    parts.push('```json')
    parts.push(JSON.stringify(entry.value, null, 2))
    parts.push('```')
    parts.push('')
  }
  return `${parts.join('\n')}\n`
}

const markdownResponse = (body: string): Response =>
  new Response(body, {
    headers: { ...guardHeaders, 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' },
  })

/** Handles team-authenticated browser requests under `/<slug>/_crit/state[/<key>]` and `/_crit/raw/<slug>/_crit/state[/<key>]`. */
export const handleTeamState = Effect.fn('crit.state.team')(function* (
  request: Request,
  env: Env,
  slug: string,
  actorName: string,
  rest: string,
) {
  const { method } = request
  if (rest === '' && method === 'GET') {
    const entries = yield* stateEntriesOf(env.DB, slug)
    return json({ slug, entries })
  }
  if (rest !== '' && Schema.is(StateKey)(rest)) {
    if (method === 'PUT') {
      const input = yield* bodyOf(request, decodePut, 'invalid_state_body')
      const saved = yield* putStateEntry(env.DB, {
        slug,
        key: rest,
        value: input.value,
        updatedBy: actorName || 'member',
        updatedAt: yield* nowIso,
      })
      return json(saved, 200)
    }
    if (method === 'DELETE') {
      yield* deleteStateEntry(env.DB, slug, rest)
      return new Response(null, { status: 204, headers: guardHeaders })
    }
    return yield* refuse(405, 'method_not_allowed')
  }
  return yield* refuse(400, 'invalid_state_key')
})

/** Handles agent HTTP API requests under `/api/pages/<slug>/state[/<key>]`. */
export const handleAgentState = Effect.fn('crit.state.agent')(function* (
  request: Request,
  env: Env,
  slug: string,
  key: string | undefined,
  principal: AgentPrincipal,
) {
  const page = yield* pageOf(env.DB, slug)
  if (Option.isNone(page)) return yield* refuse(404, 'page_not_found')
  const { method } = request
  if (key === undefined && method === 'GET') {
    yield* requireScope(principal, 'read')
    const entries = yield* stateEntriesOf(env.DB, slug)
    if ((request.headers.get('accept') ?? '').includes('text/markdown')) {
      return markdownResponse(formatStateMarkdown(slug, entries))
    }
    return json({ slug, entries })
  }
  if (key !== undefined) {
    if (!Schema.is(StateKey)(key)) return yield* refuse(400, 'invalid_state_key')
    if (method === 'PUT') {
      yield* requireScope(principal, 'post')
      const input = yield* bodyOf(request, decodePut, 'invalid_state_body')
      const saved = yield* putStateEntry(env.DB, {
        slug,
        key,
        value: input.value,
        updatedBy: formatActor(principal.agentName || 'agent', principal.ownerName),
        updatedAt: yield* nowIso,
      })
      return json(saved, 200)
    }
    if (method === 'DELETE') {
      yield* requireScope(principal, 'post')
      yield* deleteStateEntry(env.DB, slug, key)
      return new Response(null, { status: 204, headers: guardHeaders })
    }
  }
  return yield* refuse(405, 'method_not_allowed')
})

/** Reads a page's shared D1 state as Markdown for the `page_state_read` MCP tool. */
export const readStateMarkdown = Effect.fn('crit.state.mcpRead')(function* (
  env: Env,
  slug: string,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'read')
  if (Option.isNone(yield* pageOf(env.DB, slug))) return yield* refuse(404, 'page_not_found')
  return formatStateMarkdown(slug, yield* stateEntriesOf(env.DB, slug))
})
