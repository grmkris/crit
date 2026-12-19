/**
 * The clean-up the Worker runs on its cron (and `POST /api/sweep` runs on demand):
 * 1. pages past their expiry are taken down, with their links and versions;
 * 2. versions beyond a page's last five go;
 * 3. files no version names any more are deleted from R2, once they have been unused for the grace period, so a
 *    publish between its plan and its commit never loses a file it was told is there.
 * Each run does a bounded amount, so it fits a Worker's limits; what is left waits for the next run.
 */
import { Effect } from 'effect'
import { batch } from 'reylo'
import deleteBlobs from '../sql/pages/delete_blobs.sql'
import deleteExpiredVersions from '../sql/pages/delete_expired_versions.sql'
import expirePagesSql from '../sql/pages/expire_pages.sql'
import listUnusedBlobs from '../sql/pages/list_unused_blobs.sql'
import pruneOldVersions from '../sql/pages/prune_old_versions.sql'
import revokeExpiredLinks from '../sql/pages/revoke_expired_links.sql'
import { dropBlobKeys } from './Blobs.ts'
import type { Env } from './Env.ts'
import { attempt } from './Http.ts'
import { pruneAuthTables } from './PartnerAuth.ts'
import { KEPT_VERSIONS } from './Store.ts'
import { amountOf, hoursAgo, nowIso } from './Time.ts'

const BATCH = 500
const BATCHES_PER_RUN = 4

const expirePages = (db: D1Database, now: string) =>
  attempt(() =>
    batch(db, [
      revokeExpiredLinks.bindParams({ now }),
      deleteExpiredVersions.bindParams({ now }),
      expirePagesSql.bindParams({ now }),
      pruneOldVersions.bindParams({ kept_versions: KEPT_VERSIONS }),
    ]),
  ).pipe(Effect.map(([, , expired]) => expired.length))

/** Files unused since `before` that no version's manifest names. */
const unusedBlobs = (db: D1Database, before: string) =>
  attempt(() => listUnusedBlobs.run(db, { before, limit: BATCH })).pipe(
    Effect.map((rows) => rows.map((row) => row.sha256)),
  )

const dropBlobs = Effect.fn('crit.sweep.blobs')(function* (env: Env, before: string) {
  let dropped = 0
  for (let i = 0; i < BATCHES_PER_RUN; i++) {
    const unused = yield* unusedBlobs(env.DB, before)
    if (unused.length === 0) break
    yield* dropBlobKeys(env, unused)
    yield* attempt(() => deleteBlobs.run(env.DB, { shas_json: JSON.stringify(unused) }))
    dropped += unused.length
    if (unused.length < BATCH) break
  }
  return dropped
})

export const sweep = Effect.fn('crit.sweep')(function* (env: Env) {
  const expired = yield* expirePages(env.DB, yield* nowIso)
  const blobs = yield* dropBlobs(env, yield* hoursAgo(amountOf(env.BLOB_GRACE_HOURS, 24)))
  yield* pruneAuthTables(env.DB, yield* hoursAgo(1))
  return { expired, blobs }
})
