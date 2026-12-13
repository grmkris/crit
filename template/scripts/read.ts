/**
 * Reads one post or page completely (metadata, attribution, refs, backlinks, Markdown/HTML content, comments):
 *
 *   bun run read <slug> [--json]
 */
import { readSlugEndpoint } from './client.ts'

await readSlugEndpoint(process.argv.slice(2), 'Usage: bun run read <slug> [--json]', (slug) => `/api/pages/${slug}`)
