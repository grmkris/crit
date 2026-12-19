/** `@effect/ui` Commands for `@yielded/auth` 6-digit Email OTP, Logout, and OAuth 2.1 MCP grants. */
import { Command } from 'effect/ui'
import { Effect, Schema } from 'effect'
import { ApiClient } from './ApiClient.ts'
import { AppMessage } from './AppModel.ts'

const friendlyAuthTags: Record<string, string> = {
  AuthenticationRequired: 'Your session expired. Please sign in again.',
}

const tagOf = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const rawTag: unknown = Object.getOwnPropertyDescriptor(value, '_tag')?.value
  if (typeof rawTag === 'string' && rawTag.trim() !== '') return rawTag
  if ('name' in value && typeof value.name === 'string' && value.name !== 'Error' && value.name.trim() !== '') {
    return value.name
  }
  return undefined
}

const errMsg = (cause: unknown): string => {
  const tag = tagOf(cause)
  const friendly = tag !== undefined ? friendlyAuthTags[tag] : undefined
  if (friendly !== undefined) return friendly
  if (cause instanceof Error) {
    const msg = cause.message.trim()
    if (msg !== '') return msg
    const nested = tagOf(cause.cause)
    if (nested !== undefined) return friendlyAuthTags[nested] ?? nested
    if (tag !== undefined) return tag
  }
  if (tag !== undefined) return tag
  const fallback = String(cause).trim()
  return fallback !== '' && fallback !== '[object Object]' ? fallback : 'Authentication request failed.'
}

const runTask = <A>(run: () => Promise<A>, onSuccess: (value: A) => AppMessage) =>
  Effect.tryPromise({ try: run, catch: (cause) => AppMessage.FailedAction({ message: errMsg(cause) }) }).pipe(
    Effect.match({ onSuccess, onFailure: (msg) => msg }),
  )

const redirectAfterLogin = (): boolean => {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  const target = params.get('return_to') ?? params.get('next') ?? ''
  if (target.startsWith('/') && !target.startsWith('//')) {
    window.location.assign(target)
    return true
  }
  return false
}

export const RequestEmailCodeCmd = Command.make(
  'RequestEmailCodeCmd',
  { args: { email: Schema.String } },
  ({ email }) =>
    runTask(
      () => ApiClient.requestEmailCode(email),
      () => AppMessage.SentEmailCode(),
    ),
)

export const VerifyEmailCodeCmd = Command.make(
  'VerifyEmailCodeCmd',
  { args: { email: Schema.String, code: Schema.String } },
  ({ email, code }) =>
    runTask(
      async () => {
        await ApiClient.verifyEmailCode(email, code)
        redirectAfterLogin()
      },
      () => AppMessage.SignedIn(),
    ),
)

export const LogoutCmd = Command.make('LogoutCmd', { args: {} }, () =>
  runTask(
    () => ApiClient.logout(),
    () => AppMessage.LoggedOut(),
  ),
)

export const LoadOAuthGrantsCmd = Command.make('LoadOAuthGrantsCmd', { args: {} }, () =>
  runTask(
    () => ApiClient.listOAuthGrants(),
    ({ grants }) => AppMessage.LoadedGrants({ grants: [...grants] }),
  ),
)

export const RevokeOAuthGrantCmd = Command.make(
  'RevokeOAuthGrantCmd',
  { args: { grantId: Schema.String } },
  ({ grantId }) =>
    runTask(
      () => ApiClient.revokeOAuthGrant(grantId),
      () => AppMessage.RevokedGrant({ grantId }),
    ),
)
