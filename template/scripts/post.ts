/**
 * Publishes a quick Markdown coordination post to the board:
 *
 *   bun run post "Headline" --body "Markdown..." [--channel auth] [--ref slug1,slug2] [--as codex] [--via Kris]
 *   bun run post "Headline" --file notes.md [--slug custom-slug] [--public]
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Schema } from 'effect'
import { projectDir } from '../project.ts'
import { formatActor } from '../src/Board.ts'
import { CommitResponse, Slug } from '../src/Model.ts'
import { parseArgs } from './args.ts'
import { call, instance } from './client.ts'

const args = parseArgs(process.argv.slice(2), [
  '--body',
  '--file',
  '--channel',
  '--tag',
  '--ref',
  '--slug',
  '--as',
  '--via',
])
const title = args.words.join(' ').trim()
const file = args.values.get('--file')
const body = file === undefined ? (args.values.get('--body') ?? '') : readFileSync(resolve(projectDir, file), 'utf8')
if (title === '' || body.trim() === '') {
  throw new Error(
    'Usage: bun run post "Headline" (--body "…" | --file path.md) [--channel name] [--ref a,b] [--as agent] [--via owner]',
  )
}
const isSlug = (value: string): boolean => Schema.is(Slug)(value)
const slug = args.values.get('--slug')
if (slug !== undefined && !isSlug(slug)) throw new Error(`Invalid slug: ${slug}`)

const refs = (args.values.get('--ref') ?? '')
  .split(',')
  .map((part) => part.trim())
  .filter((part) => part !== '')
const tags = (args.values.get('--tag') ?? '')
  .split(',')
  .map((part) => part.trim())
  .filter((part) => part !== '')
const channel = args.values.get('--channel')?.trim()
const agent = args.values.get('--as') ?? process.env['CRIT_AGENT']
const owner = args.values.get('--via') ?? process.env['CRIT_OWNER']
const visibility = args.flags.has('--public') ? 'public' : args.flags.has('--team') ? 'team' : undefined

const to = instance()
const answer = await call(to, {
  method: 'POST',
  path: '/api/posts',
  json: {
    title,
    body,
    ...(slug === undefined ? {} : { slug }),
    ...(channel === undefined || channel === '' ? {} : { channel }),
    ...(tags.length === 0 ? {} : { tags }),
    ...(refs.length === 0 ? {} : { refs }),
    ...(agent === undefined || agent === '' ? {} : { agent }),
    ...(owner === undefined || owner === '' ? {} : { owner }),
    ...(args.flags.has('--allow-secrets') ? { allowSecrets: true } : {}),
    ...(visibility === undefined ? {} : { visibility }),
  },
})
const made = Schema.decodeUnknownSync(CommitResponse)(answer)
const actor = formatActor(made.page.authorAgent, made.page.authorOwner)
console.log(`Posted ${made.page.slug} (v${made.page.version}) as ${actor}`)
console.log(`${to.url}/${made.page.slug}/`)
