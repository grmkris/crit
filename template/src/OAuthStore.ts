/**
 * D1 persistence for `@yielded/auth`'s OAuth 2.1 Authorization Server:
 * grants (`oauth_grants`), DCR clients (`oauth_clients`), assertion replay receipts (`oauth_assertions`),
 * and per-grant scope + agent-name policies (`oauth_grant_policies`).
 */
import { OAuthServer } from '@yielded/auth'
import { DateTime, Effect, Option, Schema } from 'effect'
import { batch } from 'reylo'
import casGrant from '../sql/oauth/cas_grant.sql'
import consumeAssertion from '../sql/oauth/consume_assertion.sql'
import findConsentGrant from '../sql/oauth/find_consent_grant.sql'
import getClient from '../sql/oauth/get_client.sql'
import getGrant from '../sql/oauth/get_grant.sql'
import insertClient from '../sql/oauth/insert_client.sql'
import insertGrant from '../sql/oauth/insert_grant.sql'
import listGrants from '../sql/oauth/list_grants.sql'
import loadGrantPolicySql from '../sql/oauth/load_grant_policy.sql'
import revokeGrant from '../sql/oauth/revoke_grant.sql'
import updateGrantClientName from '../sql/oauth/update_grant_client_name.sql'
import upsertGrantPolicy from '../sql/oauth/upsert_grant_policy.sql'
import { attempt } from './Http.ts'
import type { McpScope, OAuthGrantView } from './Model.ts'
import { McpScopeSchema } from './Model.ts'

const unavailable = () => new OAuthServer.Unavailable()

const RecordJson = Schema.fromJsonString(OAuthServer.Record)
const ScopeArrayJson = Schema.fromJsonString(Schema.Array(McpScopeSchema))

const d1Op = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: unavailable })

export const oauthPersistence = (db: D1Database, onReadGrant?: (grantId: string) => void) =>
  OAuthServer.Persistence.of({
    get: (namespace, id) => {
      onReadGrant?.(id)
      return d1Op(() => getGrant.run(db, { namespace, id })).pipe(
        Effect.flatMap((row) =>
          row === null
            ? Effect.succeed(undefined)
            : Schema.decodeUnknownEffect(RecordJson)(row.record).pipe(Effect.mapError(unavailable)),
        ),
      )
    },
    insert: (namespace, id, record) =>
      Effect.gen(function* () {
        const encoded = yield* Schema.encodeEffect(RecordJson)(record).pipe(Effect.mapError(unavailable))
        const nowIso = DateTime.formatIso(yield* DateTime.now)
        const inserted = yield* d1Op(() =>
          insertGrant.run(db, {
            namespace,
            id,
            version: record.version,
            record: encoded,
            subject_id: record.subjectId ?? null,
            client_id: record.authorization.clientId,
            expires_at: record.expiresAtMillis,
            created_at: nowIso,
          }),
        )
        return inserted !== null
      }),
    compareAndSet: (namespace, id, version, record) =>
      Effect.flatMap(Schema.encodeEffect(RecordJson)(record).pipe(Effect.mapError(unavailable)), (encoded) =>
        d1Op(() =>
          casGrant.run(db, {
            namespace,
            id,
            expected_version: version,
            next_version: record.version,
            record: encoded,
            subject_id: record.subjectId ?? null,
            expires_at: record.expiresAtMillis,
          }),
        ),
      ).pipe(Effect.map((row) => row !== null)),
    revoke: (namespace, id) => d1Op(() => revokeGrant.run(db, { namespace, id })).pipe(Effect.asVoid),
    consumeAssertion: (namespace, receipt) =>
      d1Op(() =>
        consumeAssertion.run(db, { namespace, receipt: receipt.id, expires_at: receipt.expiresAtMillis }),
      ).pipe(Effect.map((row) => row !== null)),
  })

export const registeredOAuthClients = (db: D1Database) => ({
  get: (clientId: string) =>
    !/^dcr_[0-9a-f]{32}$/u.test(clientId)
      ? Effect.succeed(undefined)
      : d1Op(() => getClient.run(db, { client_id: clientId })).pipe(
          Effect.flatMap((row) => {
            if (row === null) return Effect.succeed(undefined)
            const uris = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.NonEmptyArray(Schema.String)))(
              row.redirect_uris_json,
            )
            if (Option.isNone(uris)) return Effect.fail(unavailable())
            const appType = row.application_type === 'web' ? ('web' as const) : ('native' as const)
            return Effect.succeed({
              clientId: row.client_id,
              name: row.name,
              redirectUris: uris.value,
              applicationType: appType,
              grantTypes: ['authorization_code' as const, 'refresh_token' as const],
            })
          }),
        ),
})

export const storeRegisteredClient = Effect.fn('crit.oauth.storeClient')(function* (
  db: D1Database,
  client: {
    readonly clientId: string
    readonly name: string
    readonly redirectUris: ReadonlyArray<string>
    readonly applicationType: 'web' | 'native'
  },
) {
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now)
  yield* attempt(() =>
    insertClient.run(db, {
      client_id: client.clientId,
      name: client.name,
      redirect_uris_json: JSON.stringify(client.redirectUris),
      application_type: client.applicationType,
      created_at: nowMs,
    }),
  )
})

export const findConsentGrantIdByVersion = Effect.fn('crit.oauth.findConsentGrant')(function* (
  db: D1Database,
  version: string,
) {
  const row = yield* attempt(() => findConsentGrant.run(db, { version }))
  return row?.id
})

export const saveGrantPolicy = Effect.fn('crit.oauth.savePolicy')(function* (
  db: D1Database,
  input: {
    readonly grantId: string
    readonly scopes: ReadonlyArray<McpScope>
    readonly agentName: string
    readonly clientName: string
  },
) {
  const nowIso = DateTime.formatIso(yield* DateTime.now)
  yield* attempt(() =>
    batch(db, [
      upsertGrantPolicy.bindParams({
        grant_id: input.grantId,
        scopes_json: JSON.stringify(input.scopes),
        agent_name: input.agentName,
        client_name: input.clientName,
        updated_at: nowIso,
      }),
      updateGrantClientName.bindParams({ grant_id: input.grantId, client_name: input.clientName }),
    ]),
  )
})

export const loadGrantPolicy = Effect.fn('crit.oauth.loadPolicy')(function* (db: D1Database, grantId: string) {
  const row = yield* attempt(() => loadGrantPolicySql.run(db, { grant_id: grantId }))
  if (row === null) return undefined
  const scopes = Schema.decodeUnknownOption(ScopeArrayJson)(row.scopes_json)
  return {
    scopes: Option.isSome(scopes) ? scopes.value : (['crit:read'] as const),
    agentName: row.agent_name,
    clientName: row.client_name,
  }
})

export const listOAuthGrants = Effect.fn('crit.oauth.listGrants')(function* (db: D1Database) {
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now)
  const rows = yield* attempt(() => listGrants.run(db, { now_ms: nowMs }))
  const out: Array<OAuthGrantView> = []
  for (const row of rows) {
    const rec = Schema.decodeUnknownOption(RecordJson)(row.record)
    if (Option.isNone(rec)) continue
    const policy = yield* loadGrantPolicy(db, row.id)
    const rawAgent = rec.value.claims?.['agentName']
    const agentName = typeof rawAgent === 'string' && rawAgent.trim() !== '' ? rawAgent : (policy?.agentName ?? '')
    out.push({
      grantId: row.id,
      clientId: row.client_id || rec.value.authorization.clientId,
      clientName: row.client_name || policy?.clientName || rec.value.authorization.clientId,
      agentName: agentName || row.client_name || 'agent',
      subjectEmail: row.subject_id ?? rec.value.subjectId ?? '',
      status: rec.value.status,
      scopes: [...rec.value.authorization.scopes],
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(row.expires_at)),
      createdAt: row.created_at,
    })
  }
  return out
})
