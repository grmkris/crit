/**
 * The Worker in workerd with local D1, R2, and SendEmail (`ALCHEMY_TEST_DEV=1`), made by the same `resources` a
 * project deploys. Exercises `@yielded/auth` 6-digit email OTP sign-in, stateful D1 sessions, publishing, share links,
 * public pages, team controls, per-page partner passwords, comments, OAuth 2.1 MCP, and per-agent `/mcp/<slug>`.
 */
import { expect } from 'vitest'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Test from '@alchemy.run/test/Vitest'
import * as Alchemy from 'alchemy'
import { Effect, Schema } from 'effect'
import type { SiteConfig } from '../crit.config.ts'
import { call, type Instance } from '../scripts/client.ts'
import type { PageFile } from '../scripts/guards.ts'
import { commit, manifestOf, publish } from '../scripts/publisher.ts'
import { authCsrf } from '../src/AuthContract.ts'
import { randomToken } from '../src/Crypto.ts'
import { FeedResponse, KeepResponse, LinkResponse, LinksResponse, PagesResponse, RevokeResponse } from '../src/Model.ts'
import { resources } from '../stack.ts'
import { refusal, status } from './Calls.ts'
import { afterRemoval, commenting, onPublicPage, type Seat, viewOnly } from './CommentsJourney.ts'
import { hygiene } from './HygieneJourney.ts'
import { overMcp } from './McpJourney.ts'

const publishToken = `${randomToken()}${randomToken()}`
process.env['CRIT_PUBLISH_TOKEN'] = publishToken
process.env['CRIT_SESSION_SECRET'] = `${randomToken()}${randomToken()}`

const site: SiteConfig = {
  name: 'crit-native',
  title: 'Native team',
  lead: 'The journey test.',
  account: '00000000000000000000000000000000',
  domain: undefined,
  access: { kind: 'yielded', emails: ['mira@example.com'], sessionDays: 30, emailFrom: 'noreply@example.com' },
  publicPages: true,
  outsiders: 'comment',
  expiryDays: 0,
  linkDays: 30,
  names: { 'mira@example.com': 'Mira' },
  credentials: '.local/cloud.env',
  publishEnv: '.local/crit.env',
}

const Stack = Alchemy.Stack(
  'CritNative',
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  resources(site),
)

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  stage: 'crit-native',
  dev: true,
  providers: Cloudflare.providers(),
  state: Alchemy.localState(),
  sidecar: { omitEnv: ['CLOUDFLARE_'] },
})

const Brief = Alchemy.Stack(
  'CritNativeBrief',
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  resources(
    {
      ...site,
      name: 'crit-native-brief',
      access: { kind: 'none' },
      publicPages: false,
      outsiders: 'view',
      expiryDays: 3 / 86_400,
      linkDays: 0,
    },
    { blobGraceHours: 0 },
  ),
)

const stack = beforeAll(deploy(Stack), { timeout: 180_000 })
const brief = beforeAll(deploy(Brief), { timeout: 180_000 })
afterAll(destroy(Brief), { timeout: 60_000 })
afterAll(destroy(Stack), { timeout: 60_000 })

const bytes = (value: string) => new TextEncoder().encode(value)
const film = new Uint8Array(1000).map((_, index) => index % 251)
const html = `<!doctype html><title>Spike &amp; film</title><meta name="description" content="A film to review.">
<meta name="date" content="2026-11-13"><meta name="tags" content="kris.gg, lab"><h1>Spike</h1><video src="media/film.mp4"></video>`
const files: ReadonlyArray<PageFile> = [
  { path: 'index.html', bytes: bytes(html), contentType: 'text/html; charset=utf-8' },
  { path: 'media/film.mp4', bytes: film, contentType: 'video/mp4' },
  { path: 'notes/index.html', bytes: bytes('<h1>Notes</h1>'), contentType: 'text/html; charset=utf-8' },
  { path: 'sub/page.html', bytes: bytes('<h1>A page inside</h1>'), contentType: 'text/html; charset=utf-8' },
]

const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { redirect: 'manual', headers })
const linkFor = async (to: Instance, slug: string): Promise<string> =>
  Schema.decodeUnknownSync(LinkResponse)(await call(to, { method: 'POST', path: `/api/pages/${slug}/links` })).url

const cookiePair = (res: Response): string => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

const findLatestEmailCode = (): string => {
  const emailDir = join(process.cwd(), '.alchemy', 'local', 'email', 'text')
  const latest = readdirSync(emailDir)
    .filter((name) => name.endsWith('.txt'))
    .toSorted()
    .at(-1)
  if (latest === undefined) throw new Error(`No local email captured in ${emailDir}`)
  const match = /\b(\d{6})\b/u.exec(readFileSync(join(emailDir, latest), 'utf8'))
  if (match === null) throw new Error(`No 6-digit OTP in ${latest}`)
  return match[1] ?? ''
}

const signInMember = async (url: string, email: string): Promise<Record<string, string>> => {
  try {
    rmSync(join(process.cwd(), '.alchemy', 'local', 'email'), { recursive: true, force: true })
  } catch {
    // ignore missing local email dir
  }
  const headers = { 'content-type': 'application/json', [authCsrf.header]: authCsrf.value, origin: url }
  const reqRes = await fetch(`${url}/api/auth/email/request`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email }),
  })
  expect(reqRes.status).toBe(200)
  const code = findLatestEmailCode()
  const verRes = await fetch(`${url}/api/auth/email/verify`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, code }),
  })
  expect(verRes.status).toBe(200)
  const cookie = cookiePair(verRes)
  expect(cookie).toContain('=')
  return { cookie }
}

const passkeyEnrollment = async (url: string, member: Record<string, string>) => {
  const headers = {
    ...member,
    'content-type': 'application/json',
    [authCsrf.header]: authCsrf.value,
    origin: url,
  }
  const listRes = await fetch(`${url}/api/auth/passkeyList`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ payload: { limit: 50 } }),
  })
  const listBody = await listRes.text()
  expect({ status: listRes.status, body: listBody }).toMatchObject({ status: 200 })
  const beginRes = await fetch(`${url}/api/auth/passkeyEnrollBegin`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      payload: {
        flowId: randomToken(),
        commandId: randomToken(),
        profileId: 'default',
        name: 'MacBook Touch ID',
      },
    }),
  })
  const beginBody = await beginRes.text()
  expect({ status: beginRes.status, body: beginBody }).toMatchObject({ status: 200 })
  expect(beginBody).toContain('challenge')
  expect(beginRes.headers.get('set-cookie')).toContain('request-binding')
}

const publishing = async (to: Instance) => {
  expect(await status(`${to.url}/api/pages`)).toBe(401)
  expect(await status(`${to.url}/api/pages`, { headers: { authorization: 'Bearer wrong' } })).toBe(401)
  const first = await publish(to, 'spike', files)
  expect(first.uploaded).toBe(4)
  expect(first.page).toMatchObject({ version: 1, title: 'Spike & film', description: 'A film to review.' })
  expect(first.page.date).toBe('2026-11-13')
  const again = await publish(to, 'spike', files)
  expect(again.uploaded).toBe(0)
  expect(again.page.version).toBe(2)

  const manifest = await manifestOf(files)
  const key = `native-${randomToken()}`
  const made = await commit(to, 'spike', manifest, key)
  const replay = await commit(to, 'spike', manifest, key)
  expect([made.replayed, replay.replayed]).toEqual([false, true])
  expect(replay.page.version).toBe(made.page.version)
  expect(await refusal(commit(to, 'other', manifest, key))).toBe('409 idempotency_key_reused')

  const wrong = 'a'.repeat(64)
  expect(await refusal(call(to, { method: 'PUT', path: `/api/blobs/${wrong}`, bytes: bytes('not that') }))).toBe(
    '400 hash_mismatch',
  )
  const unknown = [{ path: 'index.html', sha256: 'b'.repeat(64), size: 3, contentType: 'text/html' }]
  expect(await refusal(commit(to, 'ghost', unknown, `native-${randomToken()}`))).toBe('409 blobs_missing')
  for (const name of ['p', 's', 'api', 'mcp', 'lib', '_crit', 'cdn-cgi', 'oauth', 'login']) {
    expect({ name, outcome: await refusal(commit(to, name, manifest, `native-${randomToken()}`)) }).toEqual({
      name,
      outcome: '422 reserved_name',
    })
  }
}

const sharing = async (to: Instance) => {
  const link = await linkFor(to, 'spike')
  expect(link).toMatch(/\/s\/[A-Za-z0-9_-]{22}\/spike\/$/u)
  const page = await get(link)
  expect(page.status).toBe(200)
  expect(page.headers.get('x-robots-tag')).toContain('noindex')
  expect(page.headers.get('referrer-policy')).toBe('no-referrer')
  expect(page.headers.get('x-content-type-options')).toBe('nosniff')
  expect(page.headers.get('service-worker-allowed')).toBeNull()
  expect(await page.text()).toContain('<h1>Spike</h1>')
  const etag = page.headers.get('etag') ?? ''

  const ranged = await get(`${link}media/film.mp4`, { range: 'bytes=0-99' })
  expect(ranged.status).toBe(206)
  expect(ranged.headers.get('content-range')).toBe('bytes 0-99/1000')
  expect(new Uint8Array(await ranged.arrayBuffer())).toEqual(film.slice(0, 100))
  const tail = await get(`${link}media/film.mp4`, { range: 'bytes=-10' })
  expect(tail.headers.get('content-range')).toBe('bytes 990-999/1000')
  const beyond = await get(`${link}media/film.mp4`, { range: 'bytes=5000-' })
  expect(beyond.status).toBe(416)
  expect(beyond.headers.get('content-range')).toBe('bytes */1000')
  expect(await status(link, { headers: { 'if-none-match': etag } })).toBe(304)
  expect(await status(link, { headers: { 'if-match': '"something-else"' } })).toBe(412)
  expect(await status(link, { method: 'HEAD' })).toBe(200)

  const folder = await get(`${link.replace(/\/$/u, '')}?backdrop=refract`)
  expect(folder.status).toBe(301)
  expect(folder.headers.get('location')).toBe(`${new URL(link).pathname}?backdrop=refract`)
  expect((await get(`${link}notes?tab=2`)).headers.get('location')).toBe(`${new URL(link).pathname}notes/?tab=2`)
  expect(await status(`${link}notes/`)).toBe(200)
  expect(await status(`${link}missing.png`)).toBe(404)

  await publish(to, 'other', [files[0] ?? { path: 'index.html', bytes: bytes('x'), contentType: 'text/html' }])
  expect(await status(link.replace('/spike/', '/other/'))).toBe(404)
  expect(await status(`${to.url}/s/${randomToken()}/spike/`)).toBe(404)
  return link
}

const addresses = async (to: Instance, member: Record<string, string>, link: string) => {
  const index = await get(`${to.url}/`, member)
  expect(index.status).toBe(200)
  expect(index.headers.get('cross-origin-resource-policy')).toBe('same-origin')
  const listing = await index.text()
  expect(listing).toContain('<title>Native team</title>')
  expect(listing).toContain('id="root"')
  const assetMatch = /\/_crit\/assets\/[^"']+\.js/u.exec(listing)
  expect(assetMatch).not.toBeNull()
  const assetPath = assetMatch?.[0] ?? ''
  expect(await status(`${to.url}${assetPath}`)).toBe(200)

  const feedAll = Schema.decodeUnknownSync(FeedResponse)(await (await get(`${to.url}/_crit/api/feed`, member)).json())
  expect(feedAll.items.find((item) => item.slug === 'spike')).toMatchObject({
    title: 'Spike & film',
    links: 1,
    visibility: 'team',
    previewPath: 'media/film.mp4',
  })
  const filtered = Schema.decodeUnknownSync(FeedResponse)(
    await (await get(`${to.url}/_crit/api/feed?tag=kris.gg`, member)).json(),
  )
  expect(filtered.items.map((item) => item.slug)).toContain('spike')
  const emptyFilter = Schema.decodeUnknownSync(FeedResponse)(
    await (await get(`${to.url}/_crit/api/feed?tag=none`, member)).json(),
  )
  expect(emptyFilter.items).toEqual([])
  const postShell = await get(`${to.url}/spike/`, member)
  expect(postShell.status).toBe(200)
  const postShellHtml = await postShell.text()
  expect(postShellHtml).toContain('<title>Spike &amp; film · Native team</title>')
  expect(postShellHtml).toContain('id="root"')
  const rawPage = await get(`${to.url}/_crit/raw/spike/`, member)
  expect(rawPage.status).toBe(200)
  expect(await rawPage.text()).toContain('<h1>Spike</h1>')
  const legacyRedirect = await get(`${to.url}/?post=spike&comments=1`, member)
  expect(legacyRedirect.status).toBe(302)
  expect(legacyRedirect.headers.get('location')).toBe('/spike/?comments=1')
  expect(await status(`${to.url}/spike/media/film.mp4`, { headers: { ...member, range: 'bytes=0-9' } })).toBe(206)
  expect(await status(`${to.url}/_crit/raw/spike/media/film.mp4`, { headers: { ...member, range: 'bytes=0-9' } })).toBe(
    206,
  )
  expect(await status(`${to.url}/spike`, { headers: member })).toBe(301)
  expect(await status(`${to.url}/spike/`, { method: 'POST', headers: member })).toBe(405)
  expect(await status(`${to.url}/nothing-here/`, { headers: member })).toBe(404)

  // Unauthenticated callers get 401 on team API, 403 on raw private assets, and 302 to /?next= on HTML navigation
  expect(await status(`${to.url}/_crit/api/me`)).toBe(401)
  expect(await status(`${to.url}/_crit/api/feed`)).toBe(401)
  for (const headers of [{}, { cookie: 'crit-session=forged' }]) {
    for (const path of [
      '/spike/',
      '/_crit/raw/spike/',
      '/spike/media/film.mp4',
      '/spike/_crit/comments?page=spike',
      '/nothing-here/',
    ]) {
      expect({ path, status: await status(`${to.url}${path}`, { headers }) }).toEqual({ path, status: 403 })
    }
    expect(await status(`${to.url}/_crit/pages/spike/visibility`, { method: 'POST', headers })).toBe(403)
  }
  const htmlNav = await get(`${to.url}/spike/`, { accept: 'text/html' })
  expect(htmlNav.status).toBe(302)
  expect(htmlNav.headers.get('location')).toBe('/?next=%2Fspike%2F')

  for (const path of ['/p/spike/', '/p/spike/media/film.mp4', '/p', '/s', '/p/', '/s/']) {
    expect({ path, status: await status(`${to.url}${path}`) }).toEqual({ path, status: 404 })
  }
  expect(await status(link)).toBe(200)
  expect(await status(`${to.url}/api/pages`, { headers: member })).toBe(401)
  expect(await status(`${to.url}/mcp`, { method: 'POST', headers: member, body: '{}' })).toBe(401)
  const pele = await get(`${to.url}/lib/pele.js`)
  expect(pele.status).toBe(200)
  expect(pele.headers.get('content-type')).toContain('text/javascript')
  expect(await pele.text()).toContain('Pele 1.13.0')
  expect((await get(`${to.url}/lib/diagrams.js`)).headers.get('content-type')).toContain('text/javascript')
  expect((await get(`${to.url}/lib/base.css`)).headers.get('content-type')).toContain('text/css')
  expect(await status(`${to.url}/lib/nothing.js`)).toBe(404)
}

const visibilityOf = async (to: Instance, slug: string, visibility: 'team' | 'public') =>
  Schema.decodeUnknownSync(KeepResponse)(
    await call(to, { method: 'POST', path: `/api/pages/${slug}/visibility`, json: { visibility } }),
  ).page.visibility

const opening = async (to: Instance, member: Record<string, string>) => {
  expect(await visibilityOf(to, 'spike', 'public')).toBe('public')
  const page = await get(`${to.url}/p/spike/`)
  expect(page.status).toBe(200)
  expect(page.headers.get('x-robots-tag')).toContain('noindex')
  expect(page.headers.get('cross-origin-resource-policy')).toBeNull()
  expect(await page.text()).toContain('<h1>Spike</h1>')
  expect(await status(`${to.url}/p/spike/media/film.mp4`, { headers: { range: 'bytes=0-9' } })).toBe(206)
  expect((await get(`${to.url}/p/spike`)).headers.get('location')).toBe('/p/spike/')
  expect((await get(`${to.url}/p/spike/notes`)).headers.get('location')).toBe('/p/spike/notes/')
  expect(await status(`${to.url}/p/spike/`, { method: 'POST' })).toBe(405)
  expect(await status(`${to.url}/spike/`)).toBe(403)
  expect(await status(`${to.url}/p/other/`)).toBe(404)
  expect(await status(`${to.url}/p/nothing-here/`)).toBe(404)

  expect((await publish(to, 'spike', files)).page.visibility).toBe('public')
  expect(await status(`${to.url}/p/spike/`)).toBe(200)
  expect((await publish(to, 'spike', files, { visibility: 'team' })).page.visibility).toBe('team')
  expect(await status(`${to.url}/p/spike/`)).toBe(404)
  expect((await publish(to, 'spike', files, { visibility: 'public' })).page.visibility).toBe('public')
  expect(
    await refusal(call(to, { method: 'POST', path: '/api/pages/ghost/visibility', json: { visibility: 'public' } })),
  ).toBe('404 page_not_found')
  const updatedFeed = Schema.decodeUnknownSync(FeedResponse)(
    await (await get(`${to.url}/_crit/api/feed`, member)).json(),
  )
  expect(updatedFeed.items.find((item) => item.slug === 'spike')?.visibility).toBe('public')
}

const controls = async (to: Instance, member: Record<string, string>) => {
  const press = (path: string, fields: Record<string, string>, headers: Record<string, string>) =>
    fetch(`${to.url}/_crit/pages/${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { ...member, 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(fields).toString(),
    })
  const here = { origin: to.url }
  expect(
    (await press('spike/visibility', { visibility: 'team' }, { origin: 'https://elsewhere.example' })).status,
  ).toBe(403)
  expect((await press('spike/visibility', { visibility: 'team' }, {})).status).toBe(403)
  expect(await status(`${to.url}/p/spike/`)).toBe(200)

  const closed = await press('spike/visibility', { visibility: 'team' }, here)
  expect([closed.status, closed.headers.get('location')]).toEqual([303, '/'])
  expect(await status(`${to.url}/p/spike/`)).toBe(404)
  expect((await press('spike/visibility', { visibility: 'public' }, here)).status).toBe(303)
  expect(await status(`${to.url}/p/spike/`)).toBe(200)
  expect((await press('spike/visibility', { visibility: 'everyone' }, here)).status).toBe(400)
  expect((await press('ghost/visibility', { visibility: 'public' }, here)).status).toBe(404)
  expect(await status(`${to.url}/_crit/pages/spike/visibility`, { headers: member })).toBe(405)

  const made = await press('other/links', {}, here)
  expect(made.status).toBe(200)
  const shown = /href="([^"]+\/s\/[A-Za-z0-9_-]{22}\/other\/)"/u.exec(await made.text())?.[1] ?? ''
  expect(await status(shown)).toBe(200)
  expect((await press('other/links/revoke', {}, here)).status).toBe(303)
  expect(await status(shown)).toBe(404)

  // Per-page partner password grants access on /<slug>/ without a team session
  expect((await press('other/password', { password: 'partner-secret' }, here)).status).toBe(303)
  const gate = await get(`${to.url}/other/`)
  expect(gate.status).toBe(200)
  expect(await gate.text()).toContain('Enter the page password')
  const unlock = await fetch(`${to.url}/_crit/auth/page/other`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: to.url },
    body: new URLSearchParams({ password: 'partner-secret' }).toString(),
  })
  expect(unlock.status).toBe(303)
  const partnerCookie = cookiePair(unlock)
  expect(await status(`${to.url}/other/`, { headers: { cookie: partnerCookie } })).toBe(200)
  expect((await press('other/password/clear', {}, here)).status).toBe(303)
  expect(await status(`${to.url}/other/`, { headers: { cookie: partnerCookie } })).toBe(403)
}

const oneLink = async (to: Instance) => {
  const make = async () =>
    Schema.decodeUnknownSync(LinkResponse)(await call(to, { method: 'POST', path: '/api/pages/other/links' }))
  const [first, second] = [await make(), await make()]
  const ids = async () =>
    Schema.decodeUnknownSync(LinksResponse)(
      await call(to, { method: 'GET', path: '/api/pages/other/links' }),
    ).links.map((link) => link.id)
  expect((await ids()).toSorted()).toEqual([first.id, second.id].toSorted())
  const revoked = await call(to, { method: 'DELETE', path: `/api/pages/other/links/${first.id}` })
  expect(Schema.decodeUnknownSync(RevokeResponse)(revoked).revoked).toBe(1)
  expect([await status(first.url), await status(second.url)]).toEqual([404, 200])
  expect(await ids()).toEqual([second.id])
  const elsewhere = await call(to, { method: 'DELETE', path: `/api/pages/spike/links/${second.id}` })
  expect(Schema.decodeUnknownSync(RevokeResponse)(elsewhere).revoked).toBe(0)
  expect(await status(second.url)).toBe(200)
}

const ending = async (to: Instance, member: Record<string, string>, link: string, guest: Seat) => {
  const revoked = await call(to, { method: 'DELETE', path: '/api/pages/spike/links' })
  expect(Schema.decodeUnknownSync(RevokeResponse)(revoked).revoked).toBe(1)
  expect(await status(link)).toBe(404)
  expect(await status(`${link}media/film.mp4`)).toBe(404)
  expect(await status(`${to.url}/spike/`, { headers: member })).toBe(200)

  const fresh = await linkFor(to, 'spike')
  expect(await status(fresh)).toBe(200)
  await call(to, { method: 'DELETE', path: '/api/pages/spike' })
  expect(await status(fresh)).toBe(404)
  expect(await status(`${to.url}/spike/`, { headers: member })).toBe(404)
  expect(await status(`${to.url}/p/spike/`)).toBe(404)
  expect(await refusal(call(to, { method: 'DELETE', path: '/api/pages/spike' }))).toBe('404 page_not_found')
  await afterRemoval(to, guest)
  const { pages } = Schema.decodeUnknownSync(PagesResponse)(await call(to, { method: 'GET', path: '/api/pages' }))
  expect(pages.map((page) => page.slug).toSorted()).toEqual(['auth-fix-spike', 'auth-research', 'finding', 'other'])

  const meRes = await fetch(`${to.url}/_crit/api/me`, { headers: member })
  expect(meRes.status).toBe(200)
  const feedRes = await fetch(`${to.url}/_crit/api/feed`, { headers: member })
  expect(feedRes.status).toBe(200)
  const feed = Schema.decodeUnknownSync(FeedResponse)(await feedRes.json())
  expect(feed.items.find((item) => item.slug === 'auth-research')).toMatchObject({
    kind: 'post',
    authorAgent: 'claude',
    authorOwner: 'Mira',
    openComments: 1,
    referencedBy: ['auth-fix-spike'],
  })

  const back = await publish(to, 'spike', files)
  expect(back.uploaded).toBe(0)
  expect(back.page.version).toBeGreaterThan(3)
  expect(back.page.visibility).toBe('team')
  expect(await status(`${to.url}/spike/`, { headers: member })).toBe(200)
  expect(await status(`${to.url}/p/spike/`)).toBe(404)
}

test(
  'signs in via @yielded/auth OTP, publishes, serves team/public/shared/partner pages, and runs MCP',
  Effect.gen(function* () {
    const { url } = yield* stack
    const to: Instance = { url: url.replace(/\/+$/u, ''), token: publishToken }
    yield* Effect.promise(async () => {
      const member = await signInMember(to.url, 'Mira@Example.com')
      await passkeyEnrollment(to.url, member)
      await publishing(to)
      const link = await sharing(to)
      await addresses(to, member, link)
      const guest = await commenting(to, member, link)
      await opening(to, member)
      await onPublicPage(to, member)
      await controls(to, member)
      await oneLink(to)
      await overMcp(to)
      await ending(to, member, link, guest)
    })
  }),
  { timeout: 180_000 },
)

const withoutTeam = async (to: Instance) => {
  await publish(to, 'spike', files)
  for (const path of ['/', '/spike/', '/spike/_crit/comments?page=spike', '/p/spike/']) {
    expect({ path, status: await status(`${to.url}${path}`) }).toEqual({ path, status: 404 })
  }
  expect(await refusal(publish(to, 'spike', files, { visibility: 'public' }))).toBe('422 public_pages_off')
  const open = call(to, { method: 'POST', path: '/api/pages/spike/visibility', json: { visibility: 'public' } })
  expect(await refusal(open)).toBe('422 public_pages_off')
  await viewOnly(await linkFor(to, 'spike'))
  await call(to, { method: 'DELETE', path: '/api/pages/spike' })
}

test(
  'a site without team auth has no team side, opens no page when public pages are off, and its visitors only read',
  Effect.gen(function* () {
    const { url } = yield* brief
    const to: Instance = { url: url.replace(/\/+$/u, ''), token: publishToken }
    yield* Effect.promise(() => withoutTeam(to))
  }),
  { timeout: 60_000 },
)

test(
  'pages and links expire, kept pages stay, the clean-up takes old versions and unused files, and the Worker guards',
  Effect.gen(function* () {
    const { url } = yield* brief
    yield* Effect.promise(() => hygiene({ url: url.replace(/\/+$/u, ''), token: publishToken }))
  }),
  { timeout: 120_000 },
)
