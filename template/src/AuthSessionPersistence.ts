/**
 * Direct Reylo + Cloudflare D1 stateful session persistence for `@yielded/auth`.
 * Targets the existing `crit_auth_sessions` and `auth_accounts` tables with zero Drizzle dependency.
 */
import * as Hooks from '@yielded/auth/Hooks'
import * as AuthSchema from '@yielded/auth/Schema'
import * as Sessions from '@yielded/auth/Sessions'
import { DateTime, Effect, Layer, Schema } from 'effect'
import { SecureRandom } from 'effect/crypto'
import { batch } from 'reylo'
import bumpSecurityRevision from '../sql/auth/bump_security_revision.sql'
import establishSession from '../sql/auth/establish_session.sql'
import listSessions from '../sql/auth/list_sessions.sql'
import listSubjectCredentials from '../sql/auth/list_subject_credentials.sql'
import readAccount from '../sql/auth/read_account.sql'
import revokeAllSubjectSessions from '../sql/auth/revoke_all_subject_sessions.sql'
import revokeSessionByDigest from '../sql/auth/revoke_session_by_digest.sql'
import revokeSessionById from '../sql/auth/revoke_session_by_id.sql'
import rotateSession from '../sql/auth/rotate_session.sql'
import verifySession from '../sql/auth/verify_session.sql'
import { AccountClaims, AppAuth, authRequirement } from './AuthSchema.ts'

const StoredSessionRecord = Schema.fromJsonString(
  Schema.Struct({
    ...Sessions.SessionMetadata.fields,
    claims: AccountClaims,
    digest: AuthSchema.TokenDigest,
    provenance: Sessions.SessionAuthenticationProvenance,
    credentialVersion: Sessions.SessionCredentialVersion,
  }),
)

const encodeSessionRecord = Schema.encodeEffect(StoredSessionRecord)
const decodeSessionRecord = Schema.decodeUnknownEffect(StoredSessionRecord)

const sessionUnavailable = () => Sessions.SessionUnavailable.make({})
const sessionInvalid = () => Sessions.SessionInvalid.make({})
const staleAuth = () => Sessions.StaleAuthentication.make({})

type HookService = Hooks.LifecycleHooks['Service']
type SessionPersistence = Sessions.StatefulSessionPersistence<typeof AccountClaims.Type>

const commitWithHooks = <A, E>(
  hooks: HookService,
  mapHookError: () => E,
  owner: (journal: Hooks.CommitJournal) => Effect.Effect<A, E>,
) =>
  Hooks.coordinateCommit(owner).pipe(
    Effect.provideService(Hooks.LifecycleHooks, hooks),
    Effect.catchTag('HookConfigurationError', () => Effect.fail(mapHookError())),
    Effect.map((committed) => committed.value),
  )

const tryDb = <A, E>(run: () => Promise<A>, onError: () => E) => Effect.tryPromise({ try: run, catch: onError })

const makeAuthorityLayer = (db: D1Database) =>
  Layer.succeed(
    Sessions.AuthenticationAuthority,
    Sessions.AuthenticationAuthority.of({
      capture: Effect.fn('crit.auth.authority.capture')(function* (
        subjectId: AuthSchema.SubjectId,
        credentialIds: ReadonlyArray<string>,
      ) {
        const account = yield* tryDb(() => readAccount.run(db, { id: subjectId }), sessionUnavailable)
        if (account === null || account.enabled !== 1) return yield* staleAuth()
        const creds = yield* tryDb(() => listSubjectCredentials.run(db, { subject_id: subjectId }), sessionUnavailable)
        const existingIds = new Set(creds.map((c) => c.credential_id))
        for (const requiredId of credentialIds) {
          if (!existingIds.has(requiredId)) return yield* staleAuth()
        }
        const revision = Sessions.SecurityRevision.make(account.security_revision)
        return {
          revision: {
            subjectId,
            securityRevision: revision,
            credentials: creds.map((c) => ({
              credentialId: c.credential_id,
              revision: Sessions.SecurityRevision.make(c.revision),
            })),
          },
          requirement: authRequirement,
        }
      }),
      requirements: Effect.fn('crit.auth.authority.requirements')(function* (
        evidence: Sessions.AuthenticationEvidence,
      ) {
        const account = yield* tryDb(() => readAccount.run(db, { id: evidence.revision.subjectId }), sessionUnavailable)
        if (
          account === null ||
          account.enabled !== 1 ||
          account.security_revision !== evidence.revision.securityRevision
        ) {
          return yield* staleAuth()
        }
        return authRequirement
      }),
      approve: () => Effect.fail(sessionUnavailable()),
    }),
  )

const makeEstablish = (
  db: D1Database,
  hooks: HookService,
  random: SecureRandom.SecureRandom['Service'],
): SessionPersistence['establish'] =>
  Effect.fn('crit.auth.sessions.establish')(function* (input, prepare) {
    const account = yield* tryDb(() => readAccount.run(db, { id: input.session.subjectId }), sessionUnavailable)
    if (
      account === null ||
      account.enabled !== 1 ||
      account.security_revision !== input.evidence.revision.securityRevision
    ) {
      return yield* staleAuth()
    }
    const assessed = yield* Sessions.assessAuthentication(input.evidence, authRequirement, input.now).pipe(
      Effect.mapError(staleAuth),
    )
    if (!assessed.satisfied) return yield* staleAuth()
    const sessionId = Sessions.SessionId.make(yield* random.uuidV4())
    const nextRecord = { ...input.session, sessionId }
    const encoded = yield* encodeSessionRecord(nextRecord).pipe(Effect.mapError(sessionUnavailable))
    return yield* commitWithHooks(hooks, sessionUnavailable, (journal) =>
      Effect.gen(function* () {
        const prepared = prepare(nextRecord, journal)
        const inserted = yield* tryDb(
          () =>
            establishSession.run(db, {
              session_id: sessionId,
              subject_id: input.session.subjectId,
              digest: input.session.digest,
              expected_revision: input.evidence.revision.securityRevision,
              issued_at: DateTime.toEpochMillis(input.session.issuedAt),
              expires_at: DateTime.toEpochMillis(input.session.expiresAt),
              absolute_expires_at: DateTime.toEpochMillis(input.session.absoluteExpiresAt),
              record: encoded,
            }),
          sessionUnavailable,
        )
        if (inserted === null) return yield* staleAuth()
        return prepared
      }),
    )
  })

const makeVerify = (db: D1Database): SessionPersistence['verify'] =>
  Effect.fn('crit.auth.sessions.verify')(function* ({ digest, now }) {
    const row = yield* tryDb(
      () => verifySession.run(db, { digest, now_ms: DateTime.toEpochMillis(now) }),
      sessionUnavailable,
    )
    if (row === null) return yield* sessionInvalid()
    const decoded = yield* decodeSessionRecord(row.record).pipe(Effect.mapError(sessionInvalid))
    return {
      ...decoded,
      sessionId: Sessions.SessionId.make(row.session_id),
      subjectId: AuthSchema.SubjectId.make(row.subject_id),
      securityRevision: Sessions.SecurityRevision.make(row.security_revision),
      digest: AuthSchema.TokenDigest.make(row.digest),
      issuedAt: DateTime.makeUnsafe(row.issued_at),
      expiresAt: DateTime.makeUnsafe(row.expires_at),
      absoluteExpiresAt: DateTime.makeUnsafe(row.absolute_expires_at),
    }
  })

const makeRotate = (db: D1Database, hooks: HookService): SessionPersistence['rotate'] =>
  Effect.fn('crit.auth.sessions.rotate')(function* (input, prepare) {
    const nowMs = DateTime.toEpochMillis(input.now)
    const issuedAt = Math.max(nowMs, DateTime.toEpochMillis(input.record.issuedAt))
    const nextRecord = {
      ...input.record,
      digest: input.nextDigest,
      credentialVersion: input.nextCredentialVersion,
      issuedAt: DateTime.makeUnsafe(issuedAt),
      expiresAt: input.nextExpiresAt,
    }
    const encoded = yield* encodeSessionRecord(nextRecord).pipe(Effect.mapError(sessionUnavailable))
    return yield* commitWithHooks(hooks, sessionUnavailable, (journal) =>
      Effect.gen(function* () {
        const prepared = prepare(nextRecord, journal)
        const rotated = yield* tryDb(
          () =>
            rotateSession.run(db, {
              session_id: input.record.sessionId,
              subject_id: input.record.subjectId,
              current_digest: input.record.digest,
              expected_revision: input.record.securityRevision,
              next_digest: input.nextDigest,
              issued_at: issuedAt,
              next_expires_at: DateTime.toEpochMillis(input.nextExpiresAt),
              now_ms: nowMs,
              record: encoded,
            }),
          sessionUnavailable,
        )
        if (rotated === null) return yield* Sessions.SessionConflict.make({})
        return prepared
      }),
    )
  })

const makeRevocations = (
  db: D1Database,
  hooks: HookService,
  random: SecureRandom.SecureRandom['Service'],
): Pick<SessionPersistence, 'revokeDigest' | 'revoke' | 'revokeAll'> => ({
  revokeDigest: <A>(digest: AuthSchema.TokenDigest, prepare: Sessions.PrepareSessionCommit<boolean, A>) =>
    commitWithHooks(hooks, sessionUnavailable, (journal) =>
      tryDb(() => revokeSessionByDigest.run(db, { digest }), sessionUnavailable).pipe(
        Effect.map((row) => prepare(row !== null, journal)),
      ),
    ).pipe(Effect.withSpan('crit.auth.sessions.revokeDigest')),
  revoke: <A>(
    { subjectId, sessionId }: Parameters<SessionPersistence['revoke']>[0],
    prepare: Sessions.PrepareSessionCommit<void, A>,
  ) =>
    commitWithHooks(hooks, sessionUnavailable, (journal) =>
      Effect.gen(function* () {
        const prepared = prepare(undefined, journal)
        yield* tryDb(
          () => revokeSessionById.run(db, { session_id: sessionId, subject_id: subjectId }),
          sessionUnavailable,
        )
        return prepared
      }),
    ).pipe(Effect.withSpan('crit.auth.sessions.revoke')),
  revokeAll: <A>(
    { subjectId, expectedSecurityRevision }: Parameters<SessionPersistence['revokeAll']>[0],
    prepare: Sessions.PrepareSessionCommit<void, A>,
  ) =>
    Effect.gen(function* () {
      const nextRevision = yield* random.uuidV4()
      return yield* commitWithHooks(hooks, sessionUnavailable, (journal) =>
        Effect.gen(function* () {
          const prepared = prepare(undefined, journal)
          const [bumped] = yield* tryDb(
            () =>
              batch(db, [
                bumpSecurityRevision.bindParams({
                  subject_id: subjectId,
                  expected_revision: expectedSecurityRevision,
                  next_revision: nextRevision,
                }),
                revokeAllSubjectSessions.bindParams({ subject_id: subjectId, next_revision: nextRevision }),
              ]),
            sessionUnavailable,
          )
          if (bumped === null) return yield* staleAuth()
          return prepared
        }),
      )
    }).pipe(Effect.withSpan('crit.auth.sessions.revokeAll')),
})

const makeSessionPersistenceLayer = (db: D1Database) =>
  Layer.effect(
    AppAuth.sessions.StatefulSessionPersistence,
    Effect.gen(function* () {
      const hooks = yield* Hooks.LifecycleHooks
      const random = yield* SecureRandom.SecureRandom
      return {
        establish: makeEstablish(db, hooks, random),
        verify: makeVerify(db),
        rotate: makeRotate(db, hooks),
        ...makeRevocations(db, hooks, random),
      }
    }),
  )

const makeSessionRepositoryLayer = (db: D1Database) =>
  Layer.succeed(
    AppAuth.sessions.SessionRepository,
    AppAuth.sessions.SessionRepository.of({
      list: ({ subjectId, limit, now }) =>
        Effect.gen(function* () {
          const rows = yield* tryDb(
            () =>
              listSessions.run(db, {
                subject_id: subjectId,
                now_ms: DateTime.toEpochMillis(now),
                limit: Math.min(Math.max(limit, 1), 100),
              }),
            sessionUnavailable,
          )
          const sessions = yield* Effect.forEach(rows, (row) =>
            decodeSessionRecord(row.record).pipe(
              Effect.mapError(sessionUnavailable),
              Effect.map((decoded) => ({
                sessionId: Sessions.SessionId.make(row.session_id),
                subjectId: AuthSchema.SubjectId.make(row.subject_id),
                securityRevision: Sessions.SecurityRevision.make(row.security_revision),
                assurance: decoded.assurance,
                issuedAt: DateTime.makeUnsafe(row.issued_at),
                expiresAt: DateTime.makeUnsafe(row.expires_at),
                absoluteExpiresAt: DateTime.makeUnsafe(row.absolute_expires_at),
              })),
            ),
          )
          return { sessions }
        }).pipe(Effect.withSpan('crit.auth.sessions.list')),
    }),
  )

export const makeSessionLayers = (db: D1Database) =>
  Layer.mergeAll(makeAuthorityLayer(db), makeSessionPersistenceLayer(db), makeSessionRepositoryLayer(db))
