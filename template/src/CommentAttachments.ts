/**
 * Upload and serving for Scrawl-style annotated screenshot attachments inside comments.
 * Stored directly in crit's blob store (D1 `blob_chunks` or R2) without registering in the page `blobs`
 * garbage-collection table, so screenshots stay alive for the lifetime of their comments with zero schema changes.
 */
import { Effect, Schema } from 'effect'
import { authorizeAgent, requireScope } from './AgentAuth.ts'
import { verifyHumanSession } from './Auth.ts'
import { readBlobBody, writeBlob } from './Blobs.ts'
import { decodeBase64Bytes, sha256Hex } from './Crypto.ts'
import type { Env } from './Env.ts'
import { attempt, bodyOf, guardHeaders, json, notFound, refuse } from './Http.ts'

const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024

const AllowedMime = Schema.Literals(['image/jpeg', 'image/png', 'image/webp'])
type AllowedMime = typeof AllowedMime.Type

const UploadBody = Schema.Struct({
  base64: Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(6 * 1024 * 1024)),
  contentType: AllowedMime,
})
const decodeUpload = Schema.decodeUnknownOption(UploadBody)

const CommentAttachmentResponse = Schema.Struct({
  url: Schema.String,
  sha256: Schema.String,
  contentType: AllowedMime,
  bytes: Schema.Int,
})
type CommentAttachmentResponse = typeof CommentAttachmentResponse.Type

const extForMime = (mime: AllowedMime): string =>
  mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'

const mimeForExt = (ext: string): AllowedMime | undefined => {
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  return undefined
}

/** Handles `POST /_crit/api/comment-attachments` for a signed-in team member. */
export const uploadCommentAttachment = Effect.fn('crit.commentAttachments.upload')(function* (
  request: Request,
  env: Env,
) {
  const input = yield* bodyOf(request, decodeUpload, 'invalid_attachment')
  const bytes = decodeBase64Bytes(input.base64)
  if (bytes === undefined || bytes.byteLength === 0) return yield* refuse(400, 'invalid_attachment')
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    return yield* refuse(413, 'attachment_too_large', 'Max 4 MiB per screenshot')
  }
  const sha = yield* attempt(() => sha256Hex(bytes))
  yield* writeBlob(env, sha, bytes)
  const ext = extForMime(input.contentType)
  const payload: CommentAttachmentResponse = {
    url: `/_crit/attachments/${sha}.${ext}`,
    sha256: sha,
    contentType: input.contentType,
    bytes: bytes.byteLength,
  }
  return json(payload, 201)
})

const ATTACHMENT_PATH = /^\/_crit\/attachments\/([0-9a-f]{64})\.(jpg|jpeg|png|webp)$/u

/** Serves `GET/HEAD /_crit/attachments/<sha256>.<ext>` to signed-in members or Bearer-authenticated agents. */
export const serveCommentAttachment = (request: Request, env: Env, path: string) => {
  const match = ATTACHMENT_PATH.exec(path)
  if (match === null) return undefined
  return Effect.gen(function* () {
    if (request.method !== 'GET' && request.method !== 'HEAD') return yield* refuse(405, 'method_not_allowed')
    const session = yield* verifyHumanSession(request, env)
    if (session === undefined) {
      const principal = yield* authorizeAgent(request, env)
      yield* requireScope(principal, 'read')
    }
    const sha = match[1] ?? ''
    const mime = mimeForExt(match[2] ?? '')
    if (mime === undefined) return notFound()
    const body = yield* readBlobBody(env, sha)
    if (body === undefined) return notFound()
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        ...guardHeaders,
        'content-type': mime,
        'cache-control': 'private, max-age=31536000, immutable',
        'cross-origin-resource-policy': 'same-origin',
      },
    })
  })
}
