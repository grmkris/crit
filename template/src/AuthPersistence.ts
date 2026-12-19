/**
 * Composed Reylo + Cloudflare D1 persistence layer for `@yielded/auth` (stateful sessions + WebAuthn Passkeys).
 */
import * as Hooks from '@yielded/auth/Hooks'
import { Layer } from 'effect'
import { makePasskeyLayers } from './AuthPasskeyPersistence.ts'
import { makeSessionLayers } from './AuthSessionPersistence.ts'

export const makeAuthPersistenceLayer = (db: D1Database) =>
  Layer.mergeAll(makeSessionLayers(db), makePasskeyLayers(db)).pipe(Layer.provideMerge(Hooks.LifecycleHooks.empty))
