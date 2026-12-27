/** Settings are read from the folder `CRIT_PROJECT` names, and a misspelled one is refused. */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

const app = fileURLToPath(new URL('..', import.meta.url))
const example = readFileSync(join(app, 'crit.config.ts'), 'utf8')
let folder = ''

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'crit-project-'))
})
afterEach(() => {
  rmSync(folder, { recursive: true })
})

const nameIn = (config: string) => {
  writeFileSync(join(folder, 'crit.config.ts'), config)
  return spawnSync('bun', ['-e', "import { site } from './project.ts'; process.stdout.write(site.name)"], {
    cwd: app,
    encoding: 'utf8',
    env: { ...process.env, CRIT_PROJECT: folder },
  })
}

it('reads the settings of the named folder', () => {
  const result = nameIn(example.replace(/name: '[^']+'/u, "name: 'elsewhere'"))
  expect(result).toMatchObject({ status: 0, stdout: 'elsewhere' })
})

it('refuses a misspelled setting', () => {
  const result = nameIn(example.replace('title:', 'titel:'))
  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain('titel')
})
