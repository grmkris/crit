/**
 * crit's Alchemy v2 stack (Postbox-aligned, zero Cloudflare Access):
 * - One D1 database (`<name>-db`, retained on teardown)
 * - Optional R2 bucket (`<name>-blobs`, retained on teardown unless `storage: 'd1'`)
 * - Cloudflare Email Sending binding (`SEND_EMAIL`) when `access.kind === 'yielded'`
 * - `@yielded/auth` stateful D1 sessions (6-digit Email OTP) & OAuth 2.1 MCP server
 * - One Worker (`src/Worker.ts`) bundled via `reylo-source.ts` with Vite static `@effect/ui` SPA assets (`web/dist`)
 */
import * as Cloudflare from '@alchemy.run/cloudflare'
import { AlchemyContext } from 'alchemy/AlchemyContext'
import { retain } from 'alchemy/RemovalPolicy'
import { Config, Effect, Option } from 'effect'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SiteConfig } from './settings.ts'
import { joinTeam, type Team } from './team.ts'

/** Paths relative to the working directory, so state does not record one machine's absolute paths. */
const fromHere = (relative: string): string =>
  path.relative(process.cwd(), fileURLToPath(new URL(relative, import.meta.url)))

const compatibility = { date: '2026-12-03' }

const compatibilityFor = (isDev: boolean) =>
  isDev ? compatibility : { ...compatibility, flags: ['global_fetch_strictly_public'] }

const assetsConfigFor = (skipAssets: boolean) =>
  skipAssets
    ? {}
    : {
        assets: {
          directory: fromHere('./web/dist'),
          runWorkerFirst: ['/*', '!/_crit/assets/*'],
        },
      }

const domainConfigFor = (domain: SiteConfig['domain']) =>
  domain === undefined
    ? { workersDev: true }
    : { workersDev: false, domain: { name: domain.host, zoneName: domain.zone } }

const readSpaIndexHtml = (skipAssets: boolean): string | undefined => {
  if (skipAssets) return undefined
  const indexPath = fileURLToPath(new URL('./web/dist/index.html', import.meta.url))
  return existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : undefined
}

export interface DevOptions {
  /** Local journey only. Run requests against D1 and R2 in the same fixture database. */
  readonly storageJourney?: boolean
  /** Tests only: how long the clean-up leaves an unused file alone (24 hours when deployed). */
  readonly blobGraceHours?: number
  /** Tests only: omit static UI assets when testing headless Worker routes without `web/dist`. */
  readonly skipAssets?: boolean
}

const listed = (site: SiteConfig): Team => ({
  emails: site.access.kind === 'yielded' ? site.access.emails : [],
  names: site.names,
})

const authEnvFor = (site: SiteConfig, team: Team) =>
  Effect.gen(function* () {
    if (site.access.kind !== 'yielded') return {}
    const sessionSecret = yield* Config.Redacted('CRIT_SESSION_SECRET').pipe(Config.option)
    const sendEmail = yield* Cloudflare.Email.SendEmail('SendEmail', {})
    return {
      AUTH_MODE: 'yielded',
      TEAM_EMAILS: JSON.stringify(team.emails),
      SESSION_DAYS: String(site.access.sessionDays),
      AUTH_EMAIL_FROM: site.access.emailFrom,
      SEND_EMAIL: sendEmail,
      ...(Option.isSome(sessionSecret) ? { SESSION_SECRET: sessionSecret.value } : {}),
    }
  })

export const resources = (site: SiteConfig, dev: DevOptions = {}) =>
  Effect.gen(function* () {
    const team = joinTeam(listed(site), yield* Config.String('CRIT_TEAM').pipe(Config.withDefault('')))
    const database = yield* Cloudflare.D1.Database('Database', {
      name: `${site.name}-db`,
      migrations: fromHere('./migrations'),
    }).pipe(retain())
    const blobs =
      site.storage === 'd1'
        ? undefined
        : yield* Cloudflare.R2.Bucket('Blobs', { name: `${site.name}-blobs` }).pipe(retain())
    const { dev: isDev } = yield* AlchemyContext
    const authEnv = yield* authEnvFor(site, team)
    const spaIndexHtml = isDev ? readSpaIndexHtml(dev.skipAssets === true) : undefined
    const worker = yield* Cloudflare.Worker('Site', {
      name: site.name,
      source: {
        provider: new URL('./reylo-source.ts', import.meta.url).href,
        devMode: 'bundle' as const,
        options: { main: fromHere(isDev && dev.storageJourney ? './test/StorageWorker.ts' : './src/Worker.ts') },
      },
      compatibility: compatibilityFor(isDev),
      ...assetsConfigFor(dev.skipAssets === true),
      env: {
        DB: database,
        ...(blobs === undefined ? {} : { BLOBS: blobs }),
        ...(spaIndexHtml === undefined ? {} : { SPA_INDEX_HTML: spaIndexHtml }),
        TITLE: site.title,
        LEAD: site.lead,
        OUTSIDERS: site.outsiders,
        PUBLIC_PAGES: site.publicPages ? 'on' : 'off',
        EXPIRY_DAYS: String(site.expiryDays),
        LINK_DAYS: String(site.linkDays),
        NAMES: JSON.stringify(team.names),
        PUBLISH_TOKEN: yield* Config.Redacted('CRIT_PUBLISH_TOKEN'),
        ...authEnv,
        ...(dev.blobGraceHours === undefined ? {} : { BLOB_GRACE_HOURS: String(dev.blobGraceHours) }),
      },
      // The clean-up: expired pages, old versions and files nothing uses (src/Sweep.ts).
      crons: ['17 * * * *'],
      observability: { enabled: true, logs: { enabled: true, invocationLogs: false } },
      ...domainConfigFor(site.domain),
    })
    return { url: worker.url.as<string>() }
  })
