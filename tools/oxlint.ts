/**
 * Runs oxlint with its type-aware rules backed by Rust `tsrs-lint` (shipped by `tsrs`).
 */
import { existsSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const tsrsLintBin = path.join(root, 'node_modules', '.bin', 'tsrs-lint')
if (!existsSync(tsrsLintBin)) throw new Error(`tsrs-lint: ${tsrsLintBin} is missing; run bun install`)
const tsrsLint = path.join(root, 'tools', 'tsrs-lint.sh')

const child = Bun.spawn([path.join(root, 'node_modules', '.bin', 'oxlint'), ...Bun.argv.slice(2)], {
  cwd: root,
  env: { ...process.env, OXLINT_TSGOLINT_PATH: tsrsLint, TSRS_FAST: '0' },
  stdio: ['inherit', 'inherit', 'inherit'],
})
process.exit(await child.exited)
