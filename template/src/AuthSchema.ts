/**
 * `@yielded/auth` server contract and policy definitions for crit:
 * stateful D1 sessions + WebAuthn Passkeys (sign-in, enrollment, listing, renaming, removal).
 */
import { Auth, Passkey, Sessions } from '@yielded/auth'
import { AccountClaims, AuthApi, authCsrf } from './AuthContract.ts'

export { AccountClaims, authCsrf }

export const authRequirement = Sessions.AuthenticationRequirement.make({
  alternatives: [{ factors: ['possession'], userVerified: false, phishingResistant: false, minimumCredentials: 1 }],
  maximumAgeMillis: 300_000,
})

export const sessionConfig = Sessions.stateful({ idleTimeout: '30 days', maxAge: '30 days' })

export const AppAuth = Auth.make(AuthApi, {
  sessions: sessionConfig,
  strategies: {
    passkey: Passkey.make({}),
    passkeyMgmt: Passkey.makeManagement({
      management: {
        maximumCredentials: 10,
        maximumEvidenceAgeMillis: 300_000,
        requireImmediateInvalidation: false,
      },
    }),
  },
  defaultStrategy: 'passkey',
})

export const sessionCookieName = (secure: boolean): string => (secure ? '__Host-crit-session' : 'crit-session')
