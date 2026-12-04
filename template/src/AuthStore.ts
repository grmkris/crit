/** D1 persistence for built-in auth: per-page partner passwords, 6-digit email OTP codes, and rate limits. */
import { Effect, Option, Schema } from 'effect'
import { attempt, mustDecode } from './Http.ts'

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`

const PagePasswordRow = Schema.Struct({
  page: Schema.String,
  salt: Schema.String,
  hash: Schema.String,
  version: Schema.Int,
  expires_at: Schema.NullOr(Schema.String),
})
type PagePasswordRow = typeof PagePasswordRow.Type

const OtpRow = Schema.Struct({
  id: Schema.String,
  code_hash: Schema.String,
  attempts: Schema.Int,
})

const AttemptRow = Schema.Struct({
  failures: Schema.Int,
  window_start: Schema.String,
})

const passwordRows = mustDecode(Schema.decodeUnknownOption(Schema.Array(PagePasswordRow)), 'page_passwords row')
const otpRows = mustDecode(Schema.decodeUnknownOption(Schema.Array(OtpRow)), 'auth_codes row')
const attemptRows = mustDecode(Schema.decodeUnknownOption(Schema.Array(AttemptRow)), 'auth_attempts row')

const first = <A>(rows: ReadonlyArray<A>): Option.Option<A> => Option.fromNullishOr(rows[0])

export const activePagePassword = (db: D1Database, slug: string) =>
  attempt(() =>
    db
      .prepare(
        `SELECT page, salt, hash, version, expires_at FROM page_passwords
         WHERE page = ?1 AND (expires_at IS NULL OR expires_at > ${NOW})`,
      )
      .bind(slug)
      .all(),
  ).pipe(
    Effect.flatMap((result) => passwordRows(result.results)),
    Effect.map(first),
  )

export const upsertPagePassword = (
  db: D1Database,
  slug: string,
  salt: string,
  hash: string,
  expiresAt: string | null,
  now: string,
) =>
  attempt(() =>
    db
      .prepare(
        `INSERT INTO page_passwords (page, salt, hash, version, expires_at, updated_at)
         VALUES (?1, ?2, ?3, 1, ?4, ?5)
         ON CONFLICT (page) DO UPDATE SET salt = ?2, hash = ?3, version = page_passwords.version + 1,
           expires_at = ?4, updated_at = ?5`,
      )
      .bind(slug, salt, hash, expiresAt, now)
      .run(),
  ).pipe(Effect.flatMap(() => activePagePassword(db, slug)))

export const deletePagePassword = (db: D1Database, slug: string) =>
  attempt(() => db.prepare('DELETE FROM page_passwords WHERE page = ?1').bind(slug).run()).pipe(
    Effect.map((result) => result.meta.changes > 0),
  )

export const storeOtpCode = (
  db: D1Database,
  id: string,
  email: string,
  codeHash: string,
  expiresAt: string,
  now: string,
) =>
  attempt(() =>
    db
      .prepare(
        `INSERT INTO auth_codes (id, email, code_hash, attempts, expires_at, used_at, created_at)
         VALUES (?1, ?2, ?3, 0, ?4, NULL, ?5)`,
      )
      .bind(id, email, codeHash, expiresAt, now)
      .run(),
  )

export const consumeOtpCode = Effect.fn('crit.auth.consumeOtp')(function* (
  db: D1Database,
  email: string,
  codeHash: string,
  now: string,
) {
  const result = yield* attempt(() =>
    db
      .prepare(
        `SELECT id, code_hash, attempts FROM auth_codes
         WHERE email = ?1 AND used_at IS NULL AND expires_at > ${NOW} AND attempts < 5
         ORDER BY created_at DESC LIMIT 5`,
      )
      .bind(email)
      .all(),
  )
  const rows = yield* otpRows(result.results)
  const matched = rows.find((row) => row.code_hash === codeHash)
  if (matched === undefined) {
    if (rows.length > 0) {
      yield* attempt(() =>
        db
          .prepare(
            `UPDATE auth_codes SET attempts = attempts + 1 WHERE email = ?1 AND used_at IS NULL AND expires_at > ${NOW}`,
          )
          .bind(email)
          .run(),
      )
    }
    return false
  }
  const updated = yield* attempt(() =>
    db.prepare('UPDATE auth_codes SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL').bind(matched.id, now).run(),
  )
  if (updated.meta.changes > 0) {
    yield* attempt(() =>
      db.prepare('UPDATE auth_codes SET used_at = ?2 WHERE email = ?1 AND used_at IS NULL').bind(email, now).run(),
    )
    return true
  }
  return false
})

const maxAuthFailures = 5
const authWindowMs = 15 * 60 * 1000

export const isRateLimited = Effect.fn('crit.auth.isRateLimited')(function* (
  db: D1Database,
  bucket: string,
  nowMs: number,
) {
  const result = yield* attempt(() =>
    db.prepare('SELECT failures, window_start FROM auth_attempts WHERE bucket = ?1').bind(bucket).all(),
  )
  const row = first(yield* attemptRows(result.results))
  if (Option.isNone(row)) return false
  const startMs = Date.parse(row.value.window_start)
  if (!Number.isFinite(startMs) || nowMs - startMs > authWindowMs) return false
  return row.value.failures >= maxAuthFailures
})

export const recordAuthFailure = Effect.fn('crit.auth.recordFailure')(function* (
  db: D1Database,
  bucket: string,
  nowIso: string,
  nowMs: number,
) {
  const result = yield* attempt(() =>
    db.prepare('SELECT failures, window_start FROM auth_attempts WHERE bucket = ?1').bind(bucket).all(),
  )
  const row = first(yield* attemptRows(result.results))
  const expired =
    Option.isNone(row) ||
    !Number.isFinite(Date.parse(row.value.window_start)) ||
    nowMs - Date.parse(row.value.window_start) > authWindowMs
  if (expired) {
    yield* attempt(() =>
      db
        .prepare(
          `INSERT INTO auth_attempts (bucket, failures, window_start) VALUES (?1, 1, ?2)
           ON CONFLICT (bucket) DO UPDATE SET failures = 1, window_start = ?2`,
        )
        .bind(bucket, nowIso)
        .run(),
    )
    return
  }
  yield* attempt(() =>
    db.prepare('UPDATE auth_attempts SET failures = failures + 1 WHERE bucket = ?1').bind(bucket).run(),
  )
})

export const clearAuthFailures = (db: D1Database, bucket: string) =>
  attempt(() => db.prepare('DELETE FROM auth_attempts WHERE bucket = ?1').bind(bucket).run())

export const pruneAuthTables = (db: D1Database, cutoffIso: string) =>
  attempt(() =>
    db.batch([
      db.prepare(`DELETE FROM auth_codes WHERE expires_at <= ${NOW} OR used_at IS NOT NULL`).bind(),
      db.prepare('DELETE FROM auth_attempts WHERE window_start < ?1').bind(cutoffIso),
      db.prepare(`DELETE FROM page_passwords WHERE expires_at IS NOT NULL AND expires_at <= ${NOW}`).bind(),
    ]),
  )
