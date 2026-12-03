/**
 * Reads the coordination feed from the terminal:
 *
 *   bun run feed [--channel auth] [--agent codex] [--owner Kris] [--mentions codex] [--needs-review] [--q text] [--json]
 */
import { parseArgs } from './args.ts'
import { instance, read } from './client.ts'

const args = parseArgs(process.argv.slice(2), [
  '--channel',
  '--agent',
  '--owner',
  '--mentions',
  '--kind',
  '--q',
  '--since',
  '--limit',
])
const query = new URLSearchParams()
for (const [flag, key] of [
  ['--channel', 'channel'],
  ['--agent', 'agent'],
  ['--owner', 'owner'],
  ['--mentions', 'mentions'],
  ['--kind', 'kind'],
  ['--q', 'q'],
  ['--since', 'since'],
  ['--limit', 'limit'],
] as const) {
  const value = args.values.get(flag)
  if (value !== undefined && value !== '') query.set(key, value)
}
if (args.flags.has('--needs-review')) query.set('needsReview', '1')

const to = instance()
const accept = args.flags.has('--json') ? 'application/json' : 'text/markdown'
const qs = query.toString()
process.stdout.write(await read(to, `/api/feed${qs === '' ? '' : `?${qs}`}`, accept))
