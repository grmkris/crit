/**
 * Direct Reylo + Cloudflare D1 WebAuthn Passkey persistence for `@yielded/auth`.
 * Targets the existing `crit_auth_passkeyCredentials` and `crit_auth_passkeyFlows` tables.
 */
import * as Hooks from '@yielded/auth/Hooks'
import * as Passkey from '@yielded/auth/Passkey'
import * as AuthSchema from '@yielded/auth/Schema'
import * as Sessions from '@yielded/auth/Sessions'
import { Clock, DateTime, Effect, Layer, Option, Predicate, Schema } from 'effect'
import { batch } from 'reylo'
import consumePasskeyFlow from '../sql/auth/consume_passkey_flow.sql'
import enrollPasskey from '../sql/auth/enroll_passkey.sql'
import issuePasskeyFlow from '../sql/auth/issue_passkey_flow.sql'
import listPasskeys from '../sql/auth/list_passkeys.sql'
import readAccount from '../sql/auth/read_account.sql'
import readPasskeyById from '../sql/auth/read_passkey_by_id.sql'
import readPasskeyByKey from '../sql/auth/read_passkey_by_key.sql'
import readPasskeyFlow from '../sql/auth/read_passkey_flow.sql'
import removePasskey from '../sql/auth/remove_passkey.sql'
import renamePasskey from '../sql/auth/rename_passkey.sql'
import sweepPasskeyFlows from '../sql/auth/sweep_passkey_flows.sql'
import updatePasskeyCounter from '../sql/auth/update_passkey_counter.sql'
import { authRequirement } from './AuthSchema.ts'
import { commitWithHooks, type HookService, tryDb } from './AuthSessionPersistence.ts'

const ProfileJson = Schema.fromJsonString(Passkey.PasskeyProfile)
const CeremonyJson = Schema.fromJsonString(Passkey.PasskeyCeremony)
const encodeProfile = Schema.encodeEffect(ProfileJson)
const decodeProfile = Schema.decodeUnknownEffect(ProfileJson)
const encodeCeremony = Schema.encodeEffect(CeremonyJson)
const decodeCeremony = Schema.decodeUnknownEffect(CeremonyJson)

const passkeyUnavailable = () => Passkey.PasskeyUnavailable.make({})
const isEnrollment = Predicate.isTagged('Enrollment')
const passkeyKey = (rpId: string, protocolCredentialId: string) => `${rpId}:${protocolCredentialId}`
const bit = (flag: boolean): number => (flag ? 1 : 0)

const decodePasskeyCredential = (
  row: NonNullable<Awaited<ReturnType<typeof readPasskeyByKey.run>>>,
): Effect.Effect<Passkey.PasskeyCredential, Passkey.PasskeyUnavailable> =>
  decodeProfile(row.profile).pipe(
    Effect.mapError(passkeyUnavailable),
    Effect.map((profile): Passkey.PasskeyCredential => {
      const rev = Sessions.SecurityRevision.make(row.security_revision)
      const credRev = Sessions.SecurityRevision.make(row.credential_revision)
      return {
        requirement: authRequirement,
        credentialId: row.credential_id,
        rpId: row.rp_id,
        protocolCredentialId: Passkey.PasskeyProtocolCredentialId.make(row.protocol_credential_id),
        userHandle: Passkey.PasskeyUserHandle.make(row.user_handle),
        publicKey: row.public_key,
        algorithm: row.algorithm === -257 ? -257 : -7,
        profile,
        revision: {
          subjectId: AuthSchema.SubjectId.make(row.subject_id),
          securityRevision: rev,
          credentials: [{ credentialId: row.credential_id, revision: credRev }],
        },
        active: row.active === 1,
        primarySignIn: row.primary_sign_in === 1,
        enrollmentUserVerified: row.enrollment_user_verified === 1,
        backupEligible: row.backup_eligible === 1,
        backupState: row.backup_state === 1,
        counter: row.counter,
      }
    }),
  )

const makePasskeyCredentialsLayer = (db: D1Database) =>
  Layer.succeed(
    Passkey.PasskeyCredentials,
    Passkey.PasskeyCredentials.of({
      listForSubject: ({ subjectId }) =>
        Effect.gen(function* () {
          const account = yield* tryDb(() => readAccount.run(db, { id: subjectId }), passkeyUnavailable)
          if (account === null || account.enabled !== 1) return undefined
          const rows = yield* tryDb(
            () => listPasskeys.run(db, { subject_id: subjectId, limit: 64 }),
            passkeyUnavailable,
          )
          const rev = Sessions.SecurityRevision.make(account.security_revision)
          const firstHandle = rows[0]?.user_handle
          return {
            revision: {
              subjectId,
              securityRevision: rev,
              credentials: rows.map((row) => ({
                credentialId: row.credential_id,
                revision: Sessions.SecurityRevision.make(row.credential_revision),
              })),
            },
            ...(firstHandle === undefined ? {} : { userHandle: Passkey.PasskeyUserHandle.make(firstHandle) }),
            credentials: rows.map((row) => ({
              type: 'public-key' as const,
              id: Passkey.PasskeyProtocolCredentialId.make(row.protocol_credential_id),
            })),
          }
        }).pipe(Effect.withSpan('crit.auth.passkey.listForSubject')),
      lookup: ({ rpId, protocolCredentialId }) =>
        Effect.gen(function* () {
          const row = yield* tryDb(
            () => readPasskeyByKey.run(db, { credential_key: passkeyKey(rpId, protocolCredentialId) }),
            passkeyUnavailable,
          )
          return row === null ? undefined : yield* decodePasskeyCredential(row)
        }).pipe(Effect.withSpan('crit.auth.passkey.lookup')),
    }),
  )

const makeIssueFlow = (db: D1Database, hooks: HookService): Passkey.PasskeyPersistence['Service']['issue'] =>
  Effect.fn('crit.auth.passkey.issue')(function* ({ ceremony }, prepare) {
    const snapshot = yield* encodeCeremony(ceremony).pipe(Effect.mapError(passkeyUnavailable))
    return yield* commitWithHooks(hooks, passkeyUnavailable, (journal) =>
      tryDb(
        () =>
          issuePasskeyFlow.run(db, {
            module_id: ceremony.moduleId,
            flow_id: ceremony.flowId,
            purpose: ceremony.purpose,
            snapshot,
            request_binding_verifier: ceremony.requestBindingVerifier,
            request_binding_expires_at: ceremony.requestBindingExpiresAtMillis,
            issued_at: ceremony.issuedAtMillis,
            expires_at: ceremony.expiresAtMillis,
          }),
        passkeyUnavailable,
      ).pipe(Effect.map((row) => prepare(row !== null ? { _tag: 'Issued', ceremony } : { _tag: 'Rejected' }, journal))),
    )
  })

const makeConsumeFlow = (db: D1Database, hooks: HookService): Passkey.PasskeyPersistence['Service']['consume'] =>
  Effect.fn('crit.auth.passkey.consume')(function* ({ access, credential, assertion }, prepare) {
    const nowMs = yield* Clock.currentTimeMillis
    return yield* commitWithHooks(hooks, passkeyUnavailable, (journal) =>
      tryDb(
        () =>
          batch(db, [
            updatePasskeyCounter.bindParams({
              credential_id: credential.credentialId,
              subject_id: credential.revision.subjectId,
              next_counter: assertion.counter,
              backup_state: bit(assertion.backupState),
              now_ms: nowMs,
            }),
            consumePasskeyFlow.bindParams({
              module_id: access.moduleId,
              flow_id: access.flowId,
              purpose: access.purpose,
              verifier: access.requestBindingVerifier,
              now_ms: nowMs,
            }),
          ]),
        passkeyUnavailable,
      ).pipe(
        Effect.map(([updated, consumed]) =>
          prepare(updated !== null && consumed !== null ? 'Verified' : 'Rejected', journal),
        ),
      ),
    )
  })

const makePasskeyPersistenceLayer = (db: D1Database) =>
  Layer.effect(
    Passkey.PasskeyPersistence,
    Effect.map(Hooks.LifecycleHooks, (hooks) =>
      Passkey.PasskeyPersistence.of({
        issue: makeIssueFlow(db, hooks),
        context: Effect.fn('crit.auth.passkey.context')(function* (access) {
          const nowMs = yield* Clock.currentTimeMillis
          const row = yield* tryDb(
            () =>
              readPasskeyFlow.run(db, {
                module_id: access.moduleId,
                flow_id: access.flowId,
                purpose: access.purpose,
                verifier: access.requestBindingVerifier,
                now_ms: nowMs,
              }),
            passkeyUnavailable,
          )
          return row === null
            ? undefined
            : yield* decodeCeremony(row.snapshot).pipe(Effect.mapError(passkeyUnavailable))
        }),
        consume: makeConsumeFlow(db, hooks),
        cleanup: Effect.fn('crit.auth.passkey.cleanup')(function* (_input, prepare) {
          const nowMs = yield* Clock.currentTimeMillis
          return yield* commitWithHooks(hooks, passkeyUnavailable, (journal) =>
            tryDb(() => sweepPasskeyFlows.run(db, { now_ms: nowMs }), passkeyUnavailable).pipe(
              Effect.map(() => prepare({ removed: 0, hasMore: false }, journal)),
            ),
          )
        }),
      }),
    ),
  )

const isFreshAuth = (auth: Passkey.PasskeyActionAuthorization, maxAgeMs: number, now: DateTime.Utc) =>
  Effect.gen(function* () {
    const assessed = yield* Sessions.assessAuthentication(auth.evidence, auth.requirement, now).pipe(Effect.option)
    if (Option.isNone(assessed) || !assessed.value.satisfied) return false
    const nowMs = DateTime.toEpochMillis(now)
    return !auth.evidence.proofs.some((proof) => nowMs - DateTime.toEpochMillis(proof.verifiedAt) > maxAgeMs)
  })

const makeCompleteEnrollment = (
  db: D1Database,
  hooks: HookService,
): Passkey.PasskeyManagementPersistence['Service']['completeEnrollment'] =>
  Effect.fn('crit.auth.passkey.completeEnrollment')(function* ({ access, ceremony, verified, management }, prepare) {
    if (!isEnrollment(ceremony.context)) {
      return yield* commitWithHooks(hooks, passkeyUnavailable, (j) => Effect.succeed(prepare({ _tag: 'Rejected' }, j)))
    }
    const enrollment = ceremony.context
    const nowUtc = yield* DateTime.now
    if (!(yield* isFreshAuth(enrollment.authorization, management.maximumEvidenceAgeMillis, nowUtc))) {
      return yield* commitWithHooks(hooks, passkeyUnavailable, (j) => Effect.succeed(prepare({ _tag: 'Rejected' }, j)))
    }
    const nowMs = DateTime.toEpochMillis(nowUtc)
    const profile = yield* encodeProfile(ceremony.profile).pipe(Effect.mapError(passkeyUnavailable))
    const params = {
      credential_id: verified.protocolCredentialId,
      subject_id: enrollment.revision.subjectId,
      rp_id: ceremony.profile.rpId,
      protocol_credential_id: verified.protocolCredentialId,
      credential_key: passkeyKey(ceremony.profile.rpId, verified.protocolCredentialId),
      user_handle: enrollment.userHandle,
      public_key: verified.publicKey,
      algorithm: verified.algorithm,
      profile,
      credential_revision: enrollment.revision.securityRevision,
      primary_sign_in: bit(ceremony.profile.primarySignIn),
      enrollment_user_verified: bit(verified.userVerified),
      backup_eligible: bit(verified.backupEligible),
      backup_state: bit(verified.backupState),
      counter: verified.counter,
      name: enrollment.name,
      created_at: nowMs,
      expected_revision: enrollment.revision.securityRevision,
      max_credentials: management.maximumCredentials,
    }
    const flowParams = {
      module_id: access.moduleId,
      flow_id: access.flowId,
      purpose: 'enrollment',
      verifier: access.requestBindingVerifier,
      now_ms: nowMs,
    }
    return yield* commitWithHooks(hooks, passkeyUnavailable, (journal) =>
      tryDb(
        () => batch(db, [enrollPasskey.bindParams(params), consumePasskeyFlow.bindParams(flowParams)]),
        passkeyUnavailable,
      ).pipe(
        Effect.map(([enrolled, consumed]) =>
          prepare(
            enrolled !== null && consumed !== null
              ? {
                  _tag: 'Enrolled',
                  credential: {
                    credentialId: enrolled.credential_id,
                    name: enrolled.name,
                    primarySignIn: enrolled.primary_sign_in === 1,
                    createdAtMillis: enrolled.created_at,
                  },
                }
              : { _tag: 'Rejected' },
            journal,
          ),
        ),
      ),
    )
  })

const makePasskeyManagementLayer = (db: D1Database) =>
  Layer.effect(
    Passkey.PasskeyManagementPersistence,
    Effect.map(Hooks.LifecycleHooks, (hooks) =>
      Passkey.PasskeyManagementPersistence.of({
        list: Effect.fn('crit.auth.passkey.list')(function* ({ subjectId, limit }) {
          const rows = yield* tryDb(
            () => listPasskeys.run(db, { subject_id: subjectId, limit: Math.min(Math.max(limit, 1), 64) }),
            passkeyUnavailable,
          )
          return {
            credentials: rows.map((row) => ({
              credentialId: row.credential_id,
              name: row.name,
              primarySignIn: row.primary_sign_in === 1,
              createdAtMillis: row.created_at,
              ...(row.last_used_at === null ? {} : { lastUsedAtMillis: row.last_used_at }),
            })),
          }
        }),
        completeEnrollment: makeCompleteEnrollment(db, hooks),
        inspectRemove: ({ subjectId, credentialId }) =>
          Effect.gen(function* () {
            const row = yield* tryDb(
              () => readPasskeyById.run(db, { credential_id: credentialId, subject_id: subjectId }),
              passkeyUnavailable,
            )
            return row === null
              ? { _tag: 'Rejected' as const }
              : { _tag: 'Target' as const, credential: yield* decodePasskeyCredential(row) }
          }).pipe(Effect.withSpan('crit.auth.passkey.inspectRemove')),
        remove: ({ credential, invalidation }, prepare) =>
          commitWithHooks(hooks, passkeyUnavailable, (journal) =>
            tryDb(
              () =>
                removePasskey.run(db, {
                  credential_id: credential.credentialId,
                  subject_id: credential.revision.subjectId,
                }),
              passkeyUnavailable,
            ).pipe(
              Effect.map((row) =>
                prepare(
                  row !== null
                    ? { _tag: 'Removed', result: { credentialId: row.credential_id, invalidation } }
                    : { _tag: 'Rejected' },
                  journal,
                ),
              ),
            ),
          ).pipe(Effect.withSpan('crit.auth.passkey.remove')),
        rename: Effect.fn('crit.auth.passkey.rename')(function* ({ subjectId, credentialId, name }, prepare) {
          return yield* commitWithHooks(hooks, passkeyUnavailable, (journal) =>
            tryDb(
              () => renamePasskey.run(db, { credential_id: credentialId, subject_id: subjectId, name }),
              passkeyUnavailable,
            ).pipe(
              Effect.map((row) =>
                prepare(
                  row !== null
                    ? {
                        _tag: 'Renamed',
                        credential: {
                          credentialId: row.credential_id,
                          name: row.name,
                          primarySignIn: row.primary_sign_in === 1,
                          createdAtMillis: row.created_at,
                          ...(row.last_used_at === null ? {} : { lastUsedAtMillis: row.last_used_at }),
                        },
                      }
                    : { _tag: 'Rejected' },
                  journal,
                ),
              ),
            ),
          )
        }),
      }),
    ),
  )

export const makePasskeyLayers = (db: D1Database) =>
  Layer.mergeAll(makePasskeyCredentialsLayer(db), makePasskeyPersistenceLayer(db), makePasskeyManagementLayer(db))
