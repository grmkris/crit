/**
 * Blob storage adapter: uses R2 (`env.BLOBS`) when bound, or falls back to 512 KiB chunked rows in D1 (`blob_chunks`)
 * so crit deploys cleanly on fresh Cloudflare Free accounts that have not enabled R2.
 */
import { Effect } from 'effect'
import deleteBlobChunks from '../sql/pages/delete_blob_chunks.sql'
import readBlobChunks from '../sql/pages/read_blob_chunks.sql'
import upsertBlobChunk from '../sql/pages/upsert_blob_chunk.sql'
import { sha256Hex } from './Crypto.ts'
import type { Env } from './Env.ts'
import { attempt, refuse, type Refused, Unavailable } from './Http.ts'

const CHUNK_BYTES = 524_288

const toUint8 = (raw: unknown): Uint8Array => {
  if (raw instanceof Uint8Array) return raw
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
  if (Array.isArray(raw)) return Uint8Array.from(raw.filter((v): v is number => typeof v === 'number'))
  return new Uint8Array(0)
}

const streamToBytes = async (stream: ReadableStream): Promise<Uint8Array<ArrayBuffer>> => {
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

const writeR2 = (blobs: R2Bucket, sha: string, body: ReadableStream | Uint8Array<ArrayBuffer>) =>
  Effect.tryPromise({
    try: () => blobs.put(`blobs/${sha}`, body, { sha256: sha }),
    catch: (cause) => new Unavailable({ cause }),
  }).pipe(
    Effect.map((obj) => obj.size),
    Effect.catchTag('Unavailable', (failure): Effect.Effect<never, Refused | Unavailable> =>
      /sha-?256|checksum|digest|hash/iu.test(String(failure.cause))
        ? refuse(400, 'hash_mismatch')
        : Effect.fail(failure),
    ),
  )

const writeD1 = Effect.fn('crit.blobs.writeD1')(function* (
  db: D1Database,
  sha: string,
  body: ReadableStream | Uint8Array<ArrayBuffer>,
) {
  const bytes = body instanceof Uint8Array ? body : yield* attempt(() => streamToBytes(body))
  const actual = yield* attempt(() => sha256Hex(bytes))
  if (actual !== sha) return yield* refuse(400, 'hash_mismatch')
  const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_BYTES))
  for (let idx = 0; idx < totalChunks; idx += 1) {
    const slice = bytes.subarray(idx * CHUNK_BYTES, (idx + 1) * CHUNK_BYTES)
    const copy = new Uint8Array(slice.byteLength)
    copy.set(slice)
    yield* attempt(() => upsertBlobChunk.run(db, { sha256: sha, idx, data: copy }))
  }
  return bytes.byteLength
})

export const writeBlob = (env: Env, sha: string, body: ReadableStream | Uint8Array<ArrayBuffer>) =>
  env.BLOBS !== undefined ? writeR2(env.BLOBS, sha, body) : writeD1(env.DB, sha, body)

const readD1Range = Effect.fn('crit.blobs.readD1')(function* (
  db: D1Database,
  sha: string,
  range?: { readonly offset: number; readonly length: number },
) {
  const startIdx = range === undefined ? 0 : Math.floor(range.offset / CHUNK_BYTES)
  const endIdx =
    range === undefined ? 1_000_000 : Math.floor((range.offset + Math.max(0, range.length - 1)) / CHUNK_BYTES)
  const rows = yield* attempt(() => readBlobChunks.run(db, { sha256: sha, start_idx: startIdx, end_idx: endIdx }))
  if (rows.length === 0) return undefined
  const chunks = rows.map((row) => toUint8(row.data))
  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0)
  const joined = new Uint8Array(totalLen)
  let pos = 0
  for (const chunk of chunks) {
    joined.set(chunk, pos)
    pos += chunk.byteLength
  }
  if (range === undefined) return joined
  const localOffset = range.offset - startIdx * CHUNK_BYTES
  return joined.subarray(localOffset, localOffset + range.length)
})

export const readBlobBody = Effect.fn('crit.blobs.readBody')(function* (
  env: Env,
  sha: string,
  range?: { readonly offset: number; readonly length: number },
) {
  if (env.BLOBS !== undefined) {
    const key = `blobs/${sha}`
    const blobs = env.BLOBS
    const obj = yield* attempt(() => (range === undefined ? blobs.get(key) : blobs.get(key, { range })))
    // A site can enable R2 before it has copied older D1 pages and comment attachments.
    if (obj !== null) return obj.body
  }
  return yield* readD1Range(env.DB, sha, range)
})

export const readBlobText = Effect.fn('crit.blobs.readText')(function* (env: Env, sha: string, maxBytes: number) {
  if (env.BLOBS !== undefined) {
    const blobs = env.BLOBS
    const obj = yield* attempt(() => blobs.get(`blobs/${sha}`, { range: { offset: 0, length: maxBytes } }))
    if (obj !== null) return yield* attempt(() => obj.text())
  }
  const bytes = yield* readD1Range(env.DB, sha, { offset: 0, length: maxBytes })
  return bytes === undefined ? '' : new TextDecoder().decode(bytes)
})

export const dropBlobKeys = (env: Env, shas: ReadonlyArray<string>) => {
  const blobs = env.BLOBS
  return blobs !== undefined
    ? attempt(() => blobs.delete(shas.map((sha) => `blobs/${sha}`)))
    : attempt(() => deleteBlobChunks.run(env.DB, { shas_json: JSON.stringify(shas) }))
}
