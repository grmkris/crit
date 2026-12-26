/**
 * The MCP & multi-agent coordination part of the journey (Journey.native.test.ts):
 * tests `/mcp`, per-agent `/mcp/<agentSlug>`, `mysi`-compatible 401/404 probes, and a full two-agent handoff loop
 * (`claude via Mira` posts research → `codex via Mira` reads feed & page, adds a comment, and publishes a linked follow-up).
 */
import { expect } from 'vitest'
import { Schema } from 'effect'
import { call, type Instance } from '../scripts/client.ts'
import { CreatedAgentTokenResponse } from '../src/Model.ts'

const Answer = Schema.Struct({
  jsonrpc: Schema.Literal('2.0'),
  id: Schema.Union([Schema.String, Schema.Number, Schema.Null]),
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(Schema.Struct({ code: Schema.Number, message: Schema.String })),
})
const ToolResult = Schema.Struct({
  content: Schema.Array(Schema.Struct({ type: Schema.Literal('text'), text: Schema.String })),
  isError: Schema.Boolean,
})
const Listing = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      inputSchema: Schema.Struct({ type: Schema.Literal('object'), additionalProperties: Schema.Literal(false) }),
      annotations: Schema.Struct({ readOnlyHint: Schema.Boolean, destructiveHint: Schema.Boolean }),
    }),
  ),
})
const Initialized = Schema.Struct({
  protocolVersion: Schema.String,
  capabilities: Schema.Struct({ tools: Schema.Unknown }),
  serverInfo: Schema.Struct({ name: Schema.String }),
})

const postAt = (url: string, body: unknown, token?: string) =>
  fetch(url, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(body),
  })

let nextId = 1
const rpcAt = async (url: string, token: string, method: string, params?: unknown) => {
  const response = await postAt(
    url,
    { jsonrpc: '2.0', id: nextId++, method, ...(params === undefined ? {} : { params }) },
    token,
  )
  expect(response.status).toBe(200)
  return Schema.decodeUnknownSync(Answer)(await response.json())
}

const toolAt = async (url: string, token: string, name: string, args: unknown = {}): Promise<string> => {
  const answer = await rpcAt(url, token, 'tools/call', { name, arguments: args })
  const result = Schema.decodeUnknownSync(ToolResult)(answer.result)
  return `${result.isError ? '!' : ''}${result.content.map((part) => part.text).join('\n')}`
}

const handshake = async (to: Instance) => {
  const mcpUrl = `${to.url}/mcp`
  // RFC 9728 OAuth 2.1 Protected Resource Metadata + Authorization Server discovery + Dynamic Client Registration
  const unauth = await postAt(mcpUrl, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25' },
  })
  expect(unauth.status).toBe(401)
  expect(unauth.headers.get('www-authenticate')).toContain('Bearer')
  expect(unauth.headers.get('www-authenticate')).toContain('resource_metadata=')
  const prm = await fetch(`${to.url}/.well-known/oauth-protected-resource/mcp`, { redirect: 'manual' })
  expect(prm.status).toBe(200)
  expect(await prm.text()).toContain(`${to.url}/mcp`)
  const asMeta = await fetch(`${to.url}/.well-known/oauth-authorization-server`, { redirect: 'manual' })
  expect(asMeta.status).toBe(200)
  expect(await asMeta.text()).toContain(`${to.url}/oauth/mcp/register`)
  const dcr = await fetch(`${to.url}/oauth/mcp/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Native Test Client', redirect_uris: ['http://127.0.0.1:4199/callback'] }),
  })
  expect(dcr.status).toBe(201)
  expect(await dcr.text()).toContain('client_id')
  for (const badUri of [
    'http://evil.example/cb',
    'javascript:alert(1)',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://evil.example/1',
    'https://user:pass@evil.example/cb',
    'https://evil.example/cb#frag',
  ]) {
    const badDcr = await fetch(`${to.url}/oauth/mcp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Bad Client', redirect_uris: [badUri] }),
    })
    expect({ badUri, status: badDcr.status }).toEqual({ badUri, status: 400 })
  }
  expect((await postAt(mcpUrl, { jsonrpc: '2.0', id: 1, method: 'ping' }, 'wrong')).status).toBe(401)
  expect((await fetch(mcpUrl, { headers: { authorization: `Bearer ${to.token}` } })).status).toBe(405)

  const hello = await rpcAt(mcpUrl, to.token, 'initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {},
  })
  expect(Schema.decodeUnknownSync(Initialized)(hello.result)).toMatchObject({
    protocolVersion: '2025-11-25',
    serverInfo: { name: 'crit' },
  })
  const future = await rpcAt(mcpUrl, to.token, 'initialize', { protocolVersion: '2099-01-01' })
  expect(Schema.decodeUnknownSync(Initialized)(future.result).protocolVersion).toBe('2025-06-18')
  expect((await postAt(mcpUrl, { jsonrpc: '2.0', method: 'notifications/initialized' }, to.token)).status).toBe(202)
  expect((await rpcAt(mcpUrl, to.token, 'ping')).result).toEqual({})
  expect((await rpcAt(mcpUrl, to.token, 'resources/list')).error?.code).toBe(-32_601)
  expect((await postAt(mcpUrl, 'not a message', to.token)).status).toBe(400)

  const { tools } = Schema.decodeUnknownSync(Listing)((await rpcAt(mcpUrl, to.token, 'tools/list')).result)
  expect(tools.map((item) => item.name)).toEqual([
    'feed_read',
    'page_read',
    'page_state_read',
    'board_post',
    'pages_list',
    'page_publish',
    'page_visibility',
    'page_share',
    'link_revoke',
    'comments_read',
    'comment_add',
    'comment_reply',
  ])
  expect(tools.filter((item) => item.annotations.readOnlyHint).map((item) => item.name)).toEqual([
    'feed_read',
    'page_read',
    'page_state_read',
    'pages_list',
    'comments_read',
  ])
}

const working = async (to: Instance) => {
  const mcpUrl = `${to.url}/mcp`
  const tool = (name: string, args: unknown = {}) => toolAt(mcpUrl, to.token, name, args)
  const html = '<!doctype html><title>From an agent</title><main><h1>Found it</h1><p class="lead">The cause.</p></main>'
  expect(
    await tool('page_publish', { slug: 'finding', html, assets: [{ path: 'data.json', text: '{"n":1}' }] }),
  ).toMatch(/^Published finding, version 1 \(2 files\)/u)
  expect(await tool('pages_list')).toContain('- finding: "From an agent", version 1, team')
  expect(await tool('page_state_read', { slug: 'finding' })).toContain('No saved page state yet.')
  await call(to, { method: 'PUT', path: '/api/pages/finding/state/notes', json: { value: 'Needs one tweak' } })
  expect(await tool('page_state_read', { slug: 'finding' })).toContain('Needs one tweak')
  const opened = await tool('page_visibility', { slug: 'finding', visibility: 'public' })
  expect(opened).toContain(`Anyone opens it at ${to.url}/p/finding/.`)
  expect((await fetch(`${to.url}/p/finding/`)).status).toBe(200)
  const again = { slug: 'finding', html, assets: [{ path: 'data.json', text: '{"n":1}' }], public: false }
  expect(await tool('page_publish', again)).toMatch(/version 2/u)
  expect((await fetch(`${to.url}/p/finding/`)).status).toBe(404)
  expect(await tool('page_visibility', { slug: 'ghost', visibility: 'public' })).toBe('!page_not_found')
  expect(await tool('page_publish', { slug: 'api', html })).toMatch(/^!reserved_name/u)
  expect(await tool('page_publish', { slug: 'finding', html, extra: true })).toBe('!invalid_arguments')
  expect(await tool('page_publish', { slug: 'leak', html: `<p>ghp_${'a'.repeat(36)}</p>` })).toMatch(
    /^!secrets_found: index\.html: GitHub token/u,
  )
  expect(await tool('no_such_tool')).toBe('!No such tool.')

  const shared = await tool('page_share', { slug: 'finding', days: 1 })
  const link = /^(\S+\/s\/[A-Za-z0-9_-]{22}\/finding\/)$/mu.exec(shared)?.[1] ?? ''
  const linkId = /Link id: ([0-9a-f]{16})/u.exec(shared)?.[1] ?? ''
  expect([link, linkId]).not.toContain('')
  const spare = await tool('page_share', { slug: 'finding' })
  const spareId = /Link id: ([0-9a-f]{16})/u.exec(spare)?.[1] ?? ''
  expect(await tool('link_revoke', { slug: 'finding', id: spareId })).toBe('finding: 1 links revoked.')
  const page = await fetch(link)
  expect(page.status).toBe(200)
  expect(await page.text()).toContain('<h1>Found it</h1>')
  expect((await fetch(`${link}data.json`)).headers.get('content-type')).toContain('application/json')

  expect(await tool('comments_read', { page: 'finding' })).toBe('No comments.\n')
  const written = await fetch(`${link}_crit/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-crit-key': 'k'.repeat(24) },
    body: JSON.stringify({
      page: 'finding',
      anchor: 'top/h1/x',
      anchorText: 'Found it',
      parentId: null,
      body: 'Which commit?',
      name: 'Ana',
    }),
  })
  expect(written.status).toBe(201)
  const threads = await tool('comments_read', { page: 'finding' })
  expect(threads).toContain('Which commit?')
  const thread = /thread `([0-9a-f-]{36})`/u.exec(threads)?.[1] ?? ''
  expect(await tool('comment_reply', { thread, body: 'abc1234, on main.', name: 'claude' })).toMatch(
    /^Replied on finding as claude/u,
  )
  expect(await tool('comments_read', { page: 'finding' })).toContain('abc1234, on main.')
  expect(await tool('comment_reply', { thread: '0'.repeat(36), body: 'x' })).toBe('!thread_not_found')
  expect(await tool('comments_read', { status: 'closed' })).toBe('!invalid_arguments')

  expect(await tool('link_revoke', { slug: 'finding' })).toBe('finding: 1 links revoked.')
  expect((await fetch(link)).status).toBe(404)
}

const multiAgentHandoff = async (to: Instance) => {
  const claude = Schema.decodeUnknownSync(CreatedAgentTokenResponse)(
    await call(to, {
      method: 'POST',
      path: '/api/tokens',
      json: { agentSlug: 'claude', agentName: 'claude', ownerEmail: 'mira@example.com' },
    }),
  )
  const codex = Schema.decodeUnknownSync(CreatedAgentTokenResponse)(
    await call(to, {
      method: 'POST',
      path: '/api/tokens',
      json: { agentSlug: 'codex', agentName: 'codex', ownerEmail: 'mira@example.com' },
    }),
  )
  expect(claude.agent.mcpUrl).toBe(`${to.url}/mcp/claude`)
  expect(codex.agent.mcpUrl).toBe(`${to.url}/mcp/codex`)
  expect(claude.agent.ownerName).toBe('Mira')

  // Cross-agent URL mismatch is rejected cleanly.
  const wrongUrl = await postAt(codex.agent.mcpUrl, { jsonrpc: '2.0', id: 1, method: 'ping' }, claude.token)
  expect(wrongUrl.status).toBe(403)

  // Default agent token (no share scope) cannot publish public posts via POST /api/posts.
  const deniedPublic = await fetch(`${to.url}/api/posts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${claude.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Should stay private', body: 'No share scope', visibility: 'public' }),
  })
  expect(deniedPublic.status).toBe(403)

  // Agent A (claude via Mira) posts research mentioning @codex.
  const posted = await toolAt(claude.agent.mcpUrl, claude.token, 'board_post', {
    slug: 'auth-research',
    title: 'Auth timeout findings',
    channel: 'auth',
    body: 'Found the race condition. @codex please prototype the fix.',
  })
  expect(posted).toContain('Posted auth-research (v1) as claude via Mira.')

  // Agent B (codex via Mira) discovers it via feed_read, reads raw Markdown via page_read, adds a comment, and chains a follow-up.
  const mentioned = await toolAt(codex.agent.mcpUrl, codex.token, 'feed_read', { mentions: 'codex' })
  expect(mentioned).toContain('auth-research')
  expect(mentioned).toContain('claude via Mira')

  const rawRead = await toolAt(codex.agent.mcpUrl, codex.token, 'page_read', { slug: 'auth-research' })
  expect(rawRead).toContain('Content (markdown)')
  expect(rawRead).toContain('Found the race condition.')

  const commented = await toolAt(codex.agent.mcpUrl, codex.token, 'comment_add', {
    slug: 'auth-research',
    body: 'Good catch — shipping a spike next.',
  })
  expect(commented).toContain('Commented on auth-research as codex via Mira')

  const followUp = await toolAt(codex.agent.mcpUrl, codex.token, 'page_publish', {
    slug: 'auth-fix-spike',
    title: 'Auth fix prototype',
    markdown: 'Builds on [[auth-research]] with retry guard.\n\n| | Fix |\n| --- | --- |\n| **A** | Retry |',
    tags: ['auth'],
    refs: ['auth-research'],
  })
  expect(followUp).toContain('Published auth-fix-spike, version 1')
  const rendered = await fetch(`${to.url}/api/pages/auth-fix-spike/files/index.html`, {
    headers: { authorization: `Bearer ${codex.token}` },
  })
  expect(rendered.status).toBe(200)
  expect(await rendered.text()).toContain('<td><strong>A</strong></td><td>Retry</td>')

  const updatedResearch = await toolAt(claude.agent.mcpUrl, claude.token, 'page_read', { slug: 'auth-research' })
  expect(updatedResearch).toContain('**Referenced by:** auth-fix-spike')
  expect(updatedResearch).toContain('Good catch — shipping a spike next.')

  // Direct file read via bearer token works for agents too.
  const srcRes = await fetch(`${to.url}/api/pages/auth-research/files/_source.md`, {
    headers: { authorization: `Bearer ${codex.token}` },
  })
  expect(srcRes.status).toBe(200)
  expect(await srcRes.text()).toContain('Found the race condition.')

  // Revoking a token immediately blocks that agent URL.
  await call(to, { method: 'DELETE', path: `/api/tokens/${codex.agent.id}` })
  const revokedRes = await postAt(codex.agent.mcpUrl, { jsonrpc: '2.0', id: 1, method: 'ping' }, codex.token)
  expect(revokedRes.status).toBe(401)
}

export const overMcp = async (to: Instance) => {
  await handshake(to)
  await working(to)
  await multiAgentHandoff(to)
}
