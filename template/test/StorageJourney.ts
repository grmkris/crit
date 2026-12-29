/** Local workerd with a single site and database, before and after the R2 binding is added. */
import { expect } from 'vitest'
import { call, type Instance } from '../scripts/client.ts'
import { publish } from '../scripts/publisher.ts'
import { contentTypeOf } from '../src/ContentType.ts'
import { randomToken, sha256Hex } from '../src/Crypto.ts'
import { idempotencyHeader, maxFileBytes } from '../src/Model.ts'
import { refusal, status } from './Calls.ts'

const legacy = { 'x-test-storage': 'd1' }
const file = (path: string, bytes: Uint8Array<ArrayBuffer>) => ({ path, bytes, contentType: contentTypeOf(path) })

const limits = async (to: Instance) => {
  const backends: ReadonlyArray<'d1' | 'r2'> = ['d1', 'r2']
  for (const storage of backends) {
    const size = maxFileBytes(storage) + 1
    const sha256 = 'f'.repeat(64)
    const headers = { 'x-test-storage': storage, [idempotencyHeader]: randomToken() }
    const manifest = [{ path: 'package.apk', sha256, size, contentType: contentTypeOf('package.apk') }]
    for (const path of ['/api/publish/plan', '/api/publish/commit']) {
      const request = call(to, { path, method: 'POST', headers, json: { page: 'oversize', manifest } })
      expect(await refusal(request)).toBe(storage === 'd1' ? '413 file_too_large' : '400 invalid_manifest')
    }
    const put = call(to, {
      path: `/api/blobs/${sha256}`,
      method: 'PUT',
      headers: { ...headers, 'x-test-content-length': String(size) },
    })
    expect(await refusal(put)).toBe('413 file_too_large')
  }
}

const oldPages = async (to: Instance, member: Record<string, string>) => {
  const media = new Uint8Array(524_290)
  media.set([2, 4, 6, 8], 524_286)
  const index = new TextEncoder().encode('<title>Archived</title><p>Old version</p>')
  const files = [file('index.html', index), file('media.bin', media)]
  for (const { bytes } of files) {
    const path = `/api/blobs/${await sha256Hex(bytes)}`
    await call(to, { path, method: 'PUT', headers: legacy, bytes })
  }
  const page = await publish(to, 'archive', files)
  expect(page.uploaded).toBe(0)
  expect(page.page.title).toBe('Archived')
  const address = `${to.url}/_crit/raw/archive/`
  const html = await fetch(address, { headers: member })
  expect(await html.text()).toContain('<p>Old version</p>')
  for (const headers of [member, { ...member, ...legacy }]) {
    const range = await fetch(`${address}media.bin`, { headers: { ...headers, range: 'bytes=524286-524289' } })
    expect(range.status).toBe(206)
    expect([...new Uint8Array(await range.arrayBuffer())]).toEqual([2, 4, 6, 8])
  }
}

const oldAttachment = async (to: Instance, member: Record<string, string>) => {
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const uploaded = await fetch(`${to.url}/_crit/api/comment-attachments`, {
    method: 'POST',
    headers: { ...member, ...legacy, origin: to.url, 'content-type': 'application/json' },
    body: JSON.stringify({ contentType: 'image/png', base64 }),
  })
  expect(uploaded.status).toBe(201)
  const image = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  const url = `${to.url}/_crit/attachments/${await sha256Hex(image)}.png`
  expect(await status(url)).toBe(401)
  const reply = await fetch(url, { headers: member })
  expect(reply.status).toBe(200)
  expect(new Uint8Array(await reply.arrayBuffer())).toEqual(image)
}

const streamedFile = async (to: Instance, member: Record<string, string>) => {
  const bytes = new Uint8Array(100_000_000)
  bytes.set([7, 8, 9], bytes.length - 3)
  const result = await publish(to, 'download', [file('release.apk', bytes)])
  expect(result.uploaded).toBe(1)
  const url = `${to.url}/download/release.apk`
  expect(await status(url)).toBe(403)
  const tail = await fetch(url, { headers: { ...member, range: 'bytes=-3' } })
  expect(tail.status).toBe(206)
  expect(tail.headers.get('content-type')).toBe('application/vnd.android.package-archive')
  expect(tail.headers.get('content-range')).toBe('bytes 99999997-99999999/100000000')
  expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([7, 8, 9])
  const full = await fetch(url, { headers: member })
  expect(full.status).toBe(200)
  expect(await sha256Hex(new Uint8Array(await full.arrayBuffer()))).toBe(await sha256Hex(bytes))
}

export const storageJourney = async (to: Instance, member: Record<string, string>) => {
  await limits(to)
  await oldPages(to, member)
  await oldAttachment(to, member)
  await streamedFile(to, member)
}
