/** Pure bidirectional URL state sync (`/` feed filters and `/<slug>/?comments=1` Viewer Shell). */
import { Schema } from 'effect'

export const UrlState = Schema.Struct({
  post: Schema.NullOr(Schema.String),
  comments: Schema.Boolean,
  review: Schema.Boolean,
  channel: Schema.NullOr(Schema.String),
  agent: Schema.NullOr(Schema.String),
  owner: Schema.NullOr(Schema.String),
  q: Schema.String,
})
export type UrlState = typeof UrlState.Type

export const emptyUrlState: UrlState = {
  post: null,
  comments: false,
  review: false,
  channel: null,
  agent: null,
  owner: null,
  q: '',
}

const RESERVED_ROOTS = new Set(['p', 's', 'api', 'mcp', 'lib', '_crit', 'cdn-cgi', 'login', 'oauth'])

const trimOrNull = (raw: string | null): string | null => {
  const value = raw?.trim() ?? ''
  return value === '' ? null : value
}

const slugFromPathname = (pathname: string): string | null => {
  const match = /^\/([a-z0-9_][a-z0-9_-]{0,79})(?:\/(?:index\.html)?)?$/u.exec(pathname)
  if (match === null) return null
  const slug = match[1] ?? ''
  return slug === '' || RESERVED_ROOTS.has(slug) ? null : slug
}

export const parseUrlState = (search: string, pathname = '/'): UrlState => {
  const params = new URLSearchParams(search)
  const post = slugFromPathname(pathname) ?? trimOrNull(params.get('post'))
  return {
    post,
    comments: post !== null && params.get('comments') === '1',
    review: params.get('review') === '1',
    channel: trimOrNull(params.get('channel')),
    agent: trimOrNull(params.get('agent')),
    owner: trimOrNull(params.get('owner')),
    q: params.get('q')?.trim() ?? '',
  }
}

export const formatUrlState = (state: UrlState): string => {
  const params = new URLSearchParams()
  if (state.post !== null && state.comments) params.set('comments', '1')
  if (state.review) params.set('review', '1')
  if (state.channel !== null) params.set('channel', state.channel)
  if (state.agent !== null) params.set('agent', state.agent)
  if (state.owner !== null) params.set('owner', state.owner)
  if (state.q.trim() !== '') params.set('q', state.q.trim())
  const base = state.post === null ? '/' : `/${encodeURIComponent(state.post)}/`
  const qs = params.toString()
  return qs === '' ? base : `${base}?${qs}`
}

export const readLocationUrlState = (): UrlState =>
  typeof window === 'undefined' ? emptyUrlState : parseUrlState(window.location.search, window.location.pathname)
