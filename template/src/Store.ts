/**
 * The D1 statements for pages over immutable versions, the blobs R2 holds, and share links (migrations/0001_init.sql,
 * 0003_hygiene.sql). Queries are compiled and checked against the schema by Reylo.
 * A page or a link past its `expires_at` is gone for every reader at once; Sweep.ts tidies up after it.
 */
import { Effect, Option, Schema } from 'effect'
import { batch } from 'reylo'
import deletePagePassword from '../sql/auth/delete_page_password.sql'
import deletePageVersions from '../sql/pages/delete_page_versions.sql'
import findFlaggedBlobs from '../sql/pages/find_flagged_blobs.sql'
import findMissingBlobs from '../sql/pages/find_missing_blobs.sql'
import insertLink from '../sql/pages/insert_link.sql'
import insertVersion from '../sql/pages/insert_version.sql'
import listLinks from '../sql/pages/list_links.sql'
import listPages from '../sql/pages/list_pages.sql'
import prunePageVersions from '../sql/pages/prune_page_versions.sql'
import readHeadVersion from '../sql/pages/read_head_version.sql'
import readPage from '../sql/pages/read_page.sql'
import readSharedPage from '../sql/pages/read_shared_page.sql'
import readVersion from '../sql/pages/read_version.sql'
import readVersionByKey from '../sql/pages/read_version_by_key.sql'
import recordBlobSql from '../sql/pages/record_blob.sql'
import revokeLinkById from '../sql/pages/revoke_link_by_id.sql'
import revokePageLinks from '../sql/pages/revoke_page_links.sql'
import setKeepSql from '../sql/pages/set_keep.sql'
import setVisibilitySql from '../sql/pages/set_visibility.sql'
import softRemovePage from '../sql/pages/soft_remove_page.sql'
import touchBlobs from '../sql/pages/touch_blobs.sql'
import upsertPage from '../sql/pages/upsert_page.sql'
import { attempt, mustDecode } from './Http.ts'
import { type LinkView, Manifest, type PageKind, type PageView, type Visibility } from './Model.ts'

type PageRow = NonNullable<Awaited<ReturnType<typeof readPage.run>>>

const decodeRefs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)))
const parseRefs = (raw: string): ReadonlyArray<string> => Option.getOrElse(decodeRefs(raw), () => [])
const manifestText = mustDecode(Schema.decodeUnknownOption(Schema.fromJsonString(Manifest)), 'manifest')

const pageKindOf = (raw: string): PageKind => (raw === 'post' ? 'post' : 'page')
const visibilityOf = (raw: string): Visibility => (raw === 'public' ? 'public' : 'team')

export const viewOf = (row: PageRow): PageView => ({
  slug: row.slug,
  version: row.head_version,
  kind: pageKindOf(row.kind),
  title: row.title,
  description: row.description,
  date: row.date,
  tags: row.tags === '' ? [] : row.tags.split(','),
  updatedAt: row.updated_at,
  visibility: visibilityOf(row.visibility),
  authorAgent: row.author_agent,
  authorOwner: row.author_owner,
  postNote: row.post_note,
  previewPath: row.preview_path,
  refs: parseRefs(row.refs),
  links: row.links,
  hasPassword: row.has_password,
  keep: row.keep === 1,
  expiresAt: row.expires_at,
})

/** A live page (removed and expired pages are gone for every reader). */
export const pageOf = (db: D1Database, slug: string) =>
  attempt(() => readPage.run(db, { slug })).pipe(Effect.map(Option.fromNullishOr))

/** Live pages for the index and the `pages` command: newest publish first. Names starting with `_` are not listed. */
export const listedPages = (db: D1Database, all: boolean) =>
  attempt(() => listPages.run(db, { include_hidden: all ? 1 : 0 }))

/** A version's manifest never changes, so each isolate reads it once. */
const manifests = new Map<string, Manifest>()

export const manifestOf = (db: D1Database, slug: string, version: number) =>
  Effect.gen(function* () {
    const key = `${slug}@${version}`
    const cached = manifests.get(key)
    if (cached !== undefined) return Option.some(cached)
    const row = yield* attempt(() => readVersion.run(db, { page: slug, number: version }))
    if (row === null) return Option.none<Manifest>()
    const manifest = yield* manifestText(row.manifest)
    if (manifests.size > 200) manifests.clear()
    manifests.set(key, manifest)
    return Option.some(manifest)
  })

/** The version an idempotency key already made, if any. */
export const versionByKey = (db: D1Database, key: string) =>
  attempt(() => readVersionByKey.run(db, { key })).pipe(Effect.map(Option.fromNullishOr))

/**
 * Which of these hashes R2 does not hold yet: two statements, whatever the page's size. The ones it holds are marked
 * as seen now, so the clean-up leaves them alone while this publish is on its way to its commit.
 */
export const missingBlobs = (db: D1Database, hashes: ReadonlyArray<string>, now: string) => {
  const wanted = JSON.stringify([...new Set(hashes)])
  return attempt(() =>
    batch(db, [
      touchBlobs.bindParams({ hashes_json: wanted, now }),
      findMissingBlobs.bindParams({ hashes_json: wanted }),
    ]),
  ).pipe(Effect.map(([, rows]) => rows.map((row) => row.value)))
}

/** `flagged` is what the file looks like it holds (Guards.ts), found once at upload; null for a clean file. */
export const recordBlob = (db: D1Database, sha256: string, size: number, now: string, flagged: string | null) =>
  attempt(() => recordBlobSql.run(db, { sha256, size, now, flagged }))

/** The files among these hashes that look like they hold a secret, with what. */
export const flaggedBlobs = (db: D1Database, hashes: ReadonlyArray<string>) =>
  attempt(() => findFlaggedBlobs.run(db, { hashes_json: JSON.stringify([...new Set(hashes)]) })).pipe(
    Effect.map((rows) =>
      rows.flatMap((row) => (row.flagged === null ? [] : [{ sha256: row.sha256, flagged: row.flagged }])),
    ),
  )

export interface NewVersion {
  readonly slug: string
  readonly number: number
  readonly kind: typeof PageKind.Type
  readonly manifest: Manifest
  readonly title: string
  readonly description: string
  readonly date: string
  readonly tags: ReadonlyArray<string>
  readonly authorAgent: string
  readonly authorOwner: string
  readonly postNote: string
  readonly previewPath: string
  readonly refs: ReadonlyArray<string>
  readonly key: string
  readonly now: string
  /** When the page takes itself down unless it is kept; null for never. */
  readonly expiresAt: string | null
  /** The publish was told to go ahead although a file was flagged. */
  readonly allowedSecrets: boolean
  /** What the publish asked for; undefined keeps an old page as it is and makes a new one the team's. */
  readonly visibility: Visibility | undefined
}

/** How many versions of a page keep their files after a publish. */
export const KEPT_VERSIONS = 5

/**
 * One publish, atomically: the version, the page's head, and the versions that fall out of the last five. A version
 * number is unique per page, so of two publishes racing for it one fails with a UNIQUE error and is retried.
 */
export const writeVersion = (db: D1Database, version: NewVersion) =>
  attempt(() =>
    batch(db, [
      insertVersion.bindParams({
        slug: version.slug,
        number: version.number,
        manifest: JSON.stringify(version.manifest),
        now: version.now,
        key: version.key,
        allowed_secrets: version.allowedSecrets ? 1 : 0,
        author_agent: version.authorAgent,
        author_owner: version.authorOwner,
        post_note: version.postNote,
      }),
      upsertPage.bindParams({
        slug: version.slug,
        number: version.number,
        kind: version.kind,
        title: version.title,
        description: version.description,
        date: version.date,
        tags: version.tags.join(','),
        now: version.now,
        expires_at: version.expiresAt,
        visibility: version.visibility ?? '',
        author_agent: version.authorAgent,
        author_owner: version.authorOwner,
        post_note: version.postNote,
        preview_path: version.previewPath,
        refs: JSON.stringify(version.refs),
      }),
      prunePageVersions.bindParams({ slug: version.slug, max_number: version.number - KEPT_VERSIONS }),
    ]),
  )

/**
 * Takes a page down: no reader sees it, its links stop working, its versions go, and the name goes back to the
 * team, so a page published under it later is never public by inheritance. Files are collected later.
 */
export const removePage = (db: D1Database, slug: string, now: string) =>
  attempt(() =>
    batch(db, [
      softRemovePage.bindParams({ slug, now }),
      revokePageLinks.bindParams({ slug, now }),
      deletePagePassword.bindParams({ slug }),
      deletePageVersions.bindParams({ slug }),
    ]),
  ).pipe(Effect.map(([removed]) => removed !== null))

export interface NewLink {
  readonly id: string
  readonly hash: string
  readonly slug: string
  readonly now: string
  readonly expiresAt: string | null
}

export const addLink = (db: D1Database, link: NewLink) =>
  attempt(() =>
    insertLink.run(db, {
      id: link.id,
      hash: link.hash,
      slug: link.slug,
      now: link.now,
      expires_at: link.expiresAt,
    }),
  )

/** The links that open a page now, oldest first: their ids and times, never their tokens. */
export const linksOf = (db: D1Database, slug: string) =>
  attempt(() => listLinks.run(db, { slug })).pipe(
    Effect.map((rows) =>
      rows.flatMap((row): ReadonlyArray<LinkView> =>
        row.id === null ? [] : [{ id: row.id, createdAt: row.created_at, expiresAt: row.expires_at }],
      ),
    ),
  )

/** Opens a live page to anyone or closes it to the team; answers whether the page is there. */
export const setVisibility = (db: D1Database, slug: string, visibility: Visibility, by: string, now: string) =>
  attempt(() => setVisibilitySql.run(db, { slug, visibility, by, now })).pipe(Effect.map((row) => row !== null))

/** Keeps a page (it never expires) or lets it go again, at `expiresAt`. Answers whether the page is there. */
export const setKeep = (db: D1Database, slug: string, keep: boolean, expiresAt: string | null) =>
  attempt(() => setKeepSql.run(db, { slug, keep: keep ? 1 : 0, expires_at: keep ? null : expiresAt })).pipe(
    Effect.map((row) => row !== null),
  )

/** Revokes every link of a page; answers how many stopped working. */
export const revokeLinks = (db: D1Database, slug: string, now: string) =>
  attempt(() => revokePageLinks.run(db, { slug, now })).pipe(Effect.map((rows) => rows.length))

/** Revokes one link of a page by its id; answers how many stopped working (0 or 1). */
export const revokeLink = (db: D1Database, slug: string, id: string, now: string) =>
  attempt(() => revokeLinkById.run(db, { slug, id, now })).pipe(Effect.map((row) => (row === null ? 0 : 1)))

/** The live page a share link opens: the token's hash must be a link of exactly this page, not revoked or ended. */
export const sharedPage = (db: D1Database, hash: string, slug: string) =>
  attempt(() => readSharedPage.run(db, { hash, slug })).pipe(Effect.map(Option.fromNullishOr))

/** The last version number a name ever had, removed or not: numbers never repeat, so a cached manifest stays right. */
export const lastVersionOf = (db: D1Database, slug: string) =>
  attempt(() => readHeadVersion.run(db, { slug })).pipe(Effect.map((row) => row?.head_version ?? 0))
