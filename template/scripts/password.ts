/**
 * Sets or clears a Tier 2 per-page partner password on `/<slug>/`.
 *
 *   bun run password <slug> <passphrase> [--days 30]
 *   bun run password <slug> --clear
 */
import { Schema } from 'effect'
import { PasswordResponse, Slug } from '../src/Model.ts'
import { parseArgs } from './args.ts'
import { call, instance } from './client.ts'

const args = parseArgs(process.argv.slice(2), ['--days'])
const given = args.values.get('--days')
const days = given === undefined ? undefined : given.trim() === '' ? Number.NaN : Number(given)
const [slug, pass] = args.words
const usage = 'Usage: bun run password <slug> <passphrase> [--days <n>] | <slug> --clear'
if (slug === undefined || !Schema.is(Slug)(slug) || (days !== undefined && !(days >= 0))) throw new Error(usage)

const to = instance()
if (args.flags.has('--clear')) {
  const answer = await call(to, { method: 'DELETE', path: `/api/pages/${slug}/password` })
  Schema.decodeUnknownSync(PasswordResponse)(answer)
  console.log(`${slug}: partner password removed`)
} else {
  if (pass === undefined || pass.trim().length < 4) throw new Error(usage)
  const answer = await call(to, {
    method: 'POST',
    path: `/api/pages/${slug}/password`,
    json: days === undefined ? { password: pass.trim() } : { password: pass.trim(), days },
  })
  const res = Schema.decodeUnknownSync(PasswordResponse)(answer)
  const until = res.expiresAt === null ? 'until cleared' : `until ${res.expiresAt.slice(0, 10)}`
  console.log(`${to.url}/${slug}/ (partner password v${res.version}, works ${until})`)
}
