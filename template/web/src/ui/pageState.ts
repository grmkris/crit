/**
 * Browser client for crit's shared D1 page-state API (`/<slug>/_crit/state[/<key>]`).
 * Works both directly at `/<slug>/` and inside the Viewer Shell iframe at `/_crit/raw/<slug>/`.
 */
import { Option, Schema } from 'effect'

const RemoteStateEntrySchema = Schema.Struct({
  value: Schema.Unknown,
  updatedBy: Schema.String,
  updatedAt: Schema.String,
})

const LoadResponseSchema = Schema.Struct({
  entries: Schema.Record(Schema.String, RemoteStateEntrySchema),
})

const SaveResponseSchema = Schema.Struct({
  updatedBy: Schema.optionalKey(Schema.String),
  updatedAt: Schema.optionalKey(Schema.String),
})

const decodeLoad = Schema.decodeUnknownOption(LoadResponseSchema)
const decodeSave = Schema.decodeUnknownOption(SaveResponseSchema)

type RemoteStateEntry = typeof RemoteStateEntrySchema.Type
export type RemoteStateMap = Readonly<Record<string, RemoteStateEntry>>

const stateBaseUrl = (): string => {
  const path = window.location.pathname
  const rawMatch = /^\/_crit\/raw\/([a-z0-9_][a-z0-9_-]{0,79})(?:\/|$)/u.exec(path)
  if (rawMatch?.[1] !== undefined) return `/_crit/raw/${rawMatch[1]}/_crit/state`
  const directMatch = /^\/([a-z0-9_][a-z0-9_-]{0,79})(?:\/|$)/u.exec(path)
  if (directMatch?.[1] !== undefined) return `/${directMatch[1]}/_crit/state`
  return './_crit/state'
}

export const loadPageState = async (): Promise<{
  readonly ok: boolean
  readonly entries: RemoteStateMap
  readonly status: number
}> => {
  try {
    const res = await fetch(stateBaseUrl(), {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    })
    if (!res.ok) return { ok: false, entries: {}, status: res.status }
    const raw: unknown = await res.json()
    const decoded = decodeLoad(raw)
    if (Option.isNone(decoded)) return { ok: false, entries: {}, status: res.status }
    return { ok: true, entries: decoded.value.entries, status: res.status }
  } catch {
    return { ok: false, entries: {}, status: 0 }
  }
}

export const savePageStateKey = async (
  key: string,
  value: unknown,
): Promise<{
  readonly ok: boolean
  readonly updatedBy?: string
  readonly updatedAt?: string
  readonly status: number
}> => {
  try {
    const res = await fetch(`${stateBaseUrl()}/${encodeURIComponent(key)}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ value }),
    })
    if (!res.ok) return { ok: false, status: res.status }
    const raw: unknown = await res.json()
    const decoded = decodeSave(raw)
    if (Option.isNone(decoded)) return { ok: true, status: res.status }
    return {
      ok: true,
      ...(decoded.value.updatedBy === undefined ? {} : { updatedBy: decoded.value.updatedBy }),
      ...(decoded.value.updatedAt === undefined ? {} : { updatedAt: decoded.value.updatedAt }),
      status: res.status,
    }
  } catch {
    return { ok: false, status: 0 }
  }
}
