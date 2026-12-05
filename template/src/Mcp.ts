/**
 * `/mcp` and per-agent `/mcp/<agentSlug>`: crit as a stateless Streamable HTTP JSON-RPC 2.0 MCP server.
 * Compatible with direct MCP clients and the `mysi` gateway (Code Mode): returns `401` with `WWW-Authenticate: Bearer`
 * on missing/invalid tokens and never redirects.
 */
import { Effect, Option, Schema } from 'effect'
import { type AgentPrincipal, authorizeAgent } from './AgentAuth.ts'
import type { Env } from './Env.ts'
import { guardHeaders, json, problem, type Refused, type Unavailable } from './Http.ts'
import { tools } from './McpTools.ts'
import { AgentSlug } from './Model.ts'
import { wwwAuthenticateHeader } from './OAuth.ts'

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const fallbackVersion = '2025-06-18'

const Id = Schema.Union([Schema.String, Schema.Number])
const Message = Schema.Struct({
  jsonrpc: Schema.Literal('2.0'),
  id: Schema.optionalKey(Id),
  method: Schema.String,
  params: Schema.optionalKey(Schema.Unknown),
})
const Initialize = Schema.Struct({ protocolVersion: Schema.String })
const Call = Schema.Struct({ name: Schema.String, arguments: Schema.optionalKey(Schema.Unknown) })

const decodeMessage = Schema.decodeUnknownOption(Message)
const decodeInitialize = Schema.decodeUnknownOption(Initialize)
const decodeCall = Schema.decodeUnknownOption(Call)

type Id = typeof Id.Type
const result = (id: Id, value: unknown) => json({ jsonrpc: '2.0', id, result: value })
const failure = (id: Id | null, code: number, message: string, status = 200) =>
  json({ jsonrpc: '2.0', id, error: { code, message } }, status)

const instructions =
  'crit is a team + agents coordination board and artifact review site. Read the stream with feed_read, fetch any ' +
  'post or page completely with page_read, post findings or handoffs with board_post (use refs/[[slug]] to chain work), ' +
  'publish rich HTML or Markdown pages with page_publish, start idea threads with comment_add and answer with ' +
  'comment_reply. People resolve threads; agents do not. Only open or share pages with no private data when asked.'

const initialize = (params: unknown, agentSlug: string | undefined) => {
  const asked = Option.getOrUndefined(decodeInitialize(params))?.protocolVersion ?? ''
  return {
    protocolVersion: versions.includes(asked) ? asked : fallbackVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: {
      name: agentSlug === undefined ? 'crit' : `crit-${agentSlug}`,
      title: agentSlug === undefined ? 'crit' : `crit (${agentSlug})`,
      version: '2.0.0',
    },
    instructions,
  }
}

const listed = () => ({
  tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({
    name,
    title,
    description,
    inputSchema,
    annotations: { title, ...annotations },
  })),
})

/** A tool's answer. A refusal is the tool's own result (`isError`), so the model reads why and can correct itself. */
const call = (
  env: Env,
  origin: string,
  params: unknown,
  principal: AgentPrincipal,
): Effect.Effect<unknown, Unavailable> => {
  const asked = Option.getOrUndefined(decodeCall(params))
  const tool = tools.find((candidate) => candidate.name === asked?.name)
  if (asked === undefined || tool === undefined) {
    return Effect.succeed({ content: [{ type: 'text', text: 'No such tool.' }], isError: true })
  }
  return tool.run(env, origin, asked.arguments ?? {}, principal).pipe(
    Effect.map((text) => ({ content: [{ type: 'text', text }], isError: false })),
    Effect.catchTag('Refused', (refusal: Refused) =>
      Effect.succeed({
        content: [
          { type: 'text', text: `${refusal.error}${refusal.detail === undefined ? '' : `: ${refusal.detail}`}` },
        ],
        isError: true,
      }),
    ),
  )
}

/** Extracts the optional agent slug from `/mcp` or `/mcp/<agentSlug>`, or undefined when the path is not an MCP route. */
export const mcpAgentOf = (
  pathname: string,
): { readonly matched: true; readonly agentSlug: string | undefined } | undefined => {
  if (pathname === '/mcp') return { matched: true, agentSlug: undefined }
  const match = /^\/mcp\/([^/]+)$/u.exec(pathname)
  if (match === null) return undefined
  const slug = match[1] ?? ''
  return Schema.is(AgentSlug)(slug) ? { matched: true, agentSlug: slug } : undefined
}

const unauthorizedWithChallenge = (origin: string, refusal: Refused): Response => {
  const base = problem(refusal)
  if (refusal.status !== 401) return base
  const headers = new Headers(base.headers)
  headers.set('www-authenticate', wwwAuthenticateHeader(origin))
  return new Response(base.body, { status: base.status, headers })
}

export const mcp = Effect.fn('crit.mcp')(function* (request: Request, env: Env, url: URL, agentSlug?: string) {
  return yield* Effect.gen(function* () {
    const principal = yield* authorizeAgent(request, env, agentSlug)
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { ...guardHeaders, allow: 'POST' } })
    }
    const body: unknown = yield* Effect.orElseSucceed(
      Effect.tryPromise((): Promise<unknown> => request.json()),
      () => undefined,
    )
    const message = Option.getOrUndefined(decodeMessage(body))
    if (message === undefined) return failure(null, -32_600, 'Invalid request', 400)
    // A notification (no id) is taken and not answered.
    if (message.id === undefined) return new Response(null, { status: 202, headers: guardHeaders })
    if (message.method === 'initialize') return result(message.id, initialize(message.params, agentSlug))
    if (message.method === 'ping') return result(message.id, {})
    if (message.method === 'tools/list') return result(message.id, listed())
    if (message.method === 'tools/call')
      return result(message.id, yield* call(env, url.origin, message.params, principal))
    return failure(message.id, -32_601, 'Method not found')
  }).pipe(Effect.catchTag('Refused', (refusal) => Effect.succeed(unauthorizedWithChallenge(url.origin, refusal))))
})
