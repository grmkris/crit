import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const templateDir = resolve(import.meta.dirname, '..')
const migrationsDir = join(templateDir, 'migrations')
const localDir = join(templateDir, '.local')
const target = join(localDir, 'reylo.sqlite')
const scratch = join(localDir, `reylo-${process.pid}.sqlite`)

mkdirSync(localDir, { recursive: true })
const db = new DatabaseSync(scratch)
try {
  db.exec('PRAGMA foreign_keys = ON;')
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .toSorted()
  for (const file of files) db.exec(readFileSync(join(migrationsDir, file), 'utf8'))
  db.close()
  renameSync(scratch, target)
} finally {
  if (db.isOpen) db.close()
  rmSync(scratch, { force: true })
}
