/**
 * Reads shared D1 state saved by team members on an interactive page (inline edits, feedback notes, checkboxes),
 * so agents can pull human revisions in one command.
 *
 *   bun run state <slug>            print saved state as Markdown
 *   bun run state <slug> --json     print saved state as JSON
 */
import { readSlugEndpoint } from './client.ts'

await readSlugEndpoint(
  process.argv.slice(2),
  'Usage: bun run state <slug> [--json]',
  (slug) => `/api/pages/${slug}/state`,
)
