/**
 * The folder that holds this deployment's settings, `pages/` and `.local/`. It is this folder, or the one `CRIT_PROJECT` names, so
 * a project can keep only its settings and run crit from its own repository.
 */
import { Schema } from 'effect'
import { join, resolve } from 'node:path'
import { SiteConfig } from './settings.ts'

export const projectDir = resolve(process.env['CRIT_PROJECT'] ?? import.meta.dirname)

const loaded: unknown = await import(join(projectDir, 'crit.config.ts'))

export const { site } = Schema.decodeUnknownSync(Schema.Struct({ site: SiteConfig }))(loaded, {
  onExcessProperty: 'error',
})
