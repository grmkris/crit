/**
 * Browser-safe `@yielded/auth` contract shared between the Worker (`AuthSchema.ts`)
 * and the SPA without pulling server D1 code into Vite.
 */
import { AuthContract } from '@yielded/auth'
import { Schema } from 'effect'

export const AccountClaims = Schema.Struct({
  email: Schema.String,
  name: Schema.String,
})
export type AccountClaims = typeof AccountClaims.Type

export const AuthApi = AuthContract.make('crit/Auth', {
  claims: AccountClaims,
  basePath: '/api/auth',
})

export const authCsrf = { header: 'x-crit-csrf', value: '1' } as const
