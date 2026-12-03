/** Pure bidirectional URL query sync (`/?channel=...&agent=...&owner=...&kind=...&review=1&q=...&post=...&comments=1`). */
import { Schema } from 'effect'

export const KindTabSchema = Schema.Literals(['all', 'page', 'post'])
type KindTab = typeof KindTabSchema.Type

export const UrlState = Schema.Struct({
  post: Schema.NullOr(Schema.String),
  comments: Schema.Boolean,
  kind: KindTabSchema,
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
  kind: 'all',
  review: false,
  channel: null,
  agent: null,
  owner: null,
  q: '',
}

const trimOrNull = (raw: string | null): string | null => {
  const value = raw?.trim() ?? ''
  return value === '' ? null : value
}

const parseKind = (raw: string | null): KindTab => {
  if (raw === 'page' || raw === 'post') return raw
  return 'all'
}

export const parseUrlState = (search: string): UrlState => {
  const params = new URLSearchParams(search)
  const post = trimOrNull(params.get('post'))
  return {
    post,
    comments: post !== null && params.get('comments') === '1',
    kind: parseKind(params.get('kind')),
    review: params.get('review') === '1',
    channel: trimOrNull(params.get('channel')),
    agent: trimOrNull(params.get('agent')),
    owner: trimOrNull(params.get('owner')),
    q: params.get('q')?.trim() ?? '',
  }
}

export const formatUrlState = (state: UrlState): string => {
  const params = new URLSearchParams()
  if (state.post !== null) {
    params.set('post', state.post)
    if (state.comments) params.set('comments', '1')
  }
  if (state.kind !== 'all') params.set('kind', state.kind)
  if (state.review) params.set('review', '1')
  if (state.channel !== null) params.set('channel', state.channel)
  if (state.agent !== null) params.set('agent', state.agent)
  if (state.owner !== null) params.set('owner', state.owner)
  if (state.q.trim() !== '') params.set('q', state.q.trim())
  const qs = params.toString()
  return qs === '' ? '/' : `/?${qs}`
}

export const readLocationUrlState = (): UrlState =>
  typeof window === 'undefined' ? emptyUrlState : parseUrlState(window.location.search)
