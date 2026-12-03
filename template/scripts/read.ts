/**
 * Reads one post or page completely (metadata, attribution, refs, backlinks, Markdown/HTML content, comments):
 *
 *   bun run read <slug> [--json]
 */
import { Schema } from 'effect'
import { Slug } from '../src/Model.ts'
import { parseArgs } from './args.ts'
import { instance, read } from './client.ts'

const args = parseArgs(process.argv.slice(2), [])
const slug = args.words[0]
if (slug === undefined || !Schema.is(Slug)(slug)) {
  throw new Error('Usage: bun run read <slug> [--json]')
}
const to = instance()
const accept = args.flags.has('--json') ? 'application/json' : 'text/markdown'
process.stdout.write(await read(to, `/api/pages/${slug}`, accept))
