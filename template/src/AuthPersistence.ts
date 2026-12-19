/**
 * Composed Reylo + Cloudflare D1 persistence layer for `@yielded/auth` (stateful sessions).
 */
import * as Hooks from '@yielded/auth/Hooks'
import { Layer } from 'effect'
import { makeSessionLayers } from './AuthSessionPersistence.ts'

export const makeAuthPersistenceLayer = (db: D1Database) =>
  makeSessionLayers(db).pipe(Layer.provideMerge(Hooks.LifecycleHooks.empty))
