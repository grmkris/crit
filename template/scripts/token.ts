/**
 * Manages per-agent tokens and dedicated `/mcp/<agent>` URLs:
 *
 *   bun run token mint <agent-slug> [--name "Claude"] [--owner kris@example.com] [--owner-name Kris] [--scopes read,post,comment,publish]
 *   bun run token list
 *   bun run token revoke <token-id>
 */
import { Schema } from 'effect'
import { AgentScope, AgentSlug, AgentTokensResponse, CreatedAgentTokenResponse } from '../src/Model.ts'
import { parseArgs } from './args.ts'
import { call, instance } from './client.ts'

const args = parseArgs(process.argv.slice(2), ['--name', '--owner', '--owner-name', '--scopes'])
const [cmd, target] = args.words
const to = instance()

if (cmd === 'mint') {
  if (target === undefined || !Schema.is(AgentSlug)(target)) {
    throw new Error(
      'Usage: bun run token mint <agent-slug> [--name "…"] [--owner email] [--owner-name "…"] [--scopes read,post,comment,publish]',
    )
  }
  const scopesRaw = args.values.get('--scopes')
  const scopes =
    scopesRaw === undefined
      ? undefined
      : scopesRaw
          .split(',')
          .map((part) => part.trim())
          .filter((part): part is AgentScope => Schema.is(AgentScope)(part))
  const answer = await call(to, {
    method: 'POST',
    path: '/api/tokens',
    json: {
      agentSlug: target,
      ...(args.values.get('--name') === undefined ? {} : { agentName: args.values.get('--name') }),
      ...(args.values.get('--owner') === undefined ? {} : { ownerEmail: args.values.get('--owner') }),
      ...(args.values.get('--owner-name') === undefined ? {} : { ownerName: args.values.get('--owner-name') }),
      ...(scopes === undefined || scopes.length === 0 ? {} : { scopes }),
    },
  })
  const made = Schema.decodeUnknownSync(CreatedAgentTokenResponse)(answer)
  console.log(`Agent: ${made.agent.agentName} (${made.agent.agentSlug})`)
  if (made.agent.ownerName !== '' || made.agent.ownerEmail !== '') {
    console.log(`Owner: ${made.agent.ownerName || made.agent.ownerEmail}`)
  }
  console.log(`MCP URL: ${made.agent.mcpUrl}`)
  console.log(`Token (shown once): ${made.token}`)
  console.log(`Scopes: ${made.agent.scopes.join(', ')}`)
  console.log(`Token ID: ${made.agent.id}`)
} else if (cmd === 'list') {
  const { tokens } = Schema.decodeUnknownSync(AgentTokensResponse)(
    await call(to, { method: 'GET', path: '/api/tokens' }),
  )
  if (tokens.length === 0) {
    console.log('No active per-agent tokens.')
  } else {
    for (const item of tokens) {
      const owner = item.ownerName || item.ownerEmail || 'unassigned'
      console.log(
        `${item.id}  ${item.agentSlug} (${item.agentName} via ${owner})  ${item.mcpUrl}  [${item.scopes.join(',')}]`,
      )
    }
  }
} else if (cmd === 'revoke') {
  if (target === undefined || !/^[0-9a-f-]{36}$/u.test(target)) {
    throw new Error('Usage: bun run token revoke <token-id>')
  }
  await call(to, { method: 'DELETE', path: `/api/tokens/${target}` })
  console.log(`Revoked ${target}`)
} else {
  throw new Error('Usage: bun run token mint <agent-slug> | list | revoke <token-id>')
}
