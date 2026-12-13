/**
 * Builds an `@effect/ui` + `@effect/ui-kit` + Tailwind CSS v4 interactive page from `pages/<slug>.src/`
 * into `pages/<slug>/` (keeping any existing `media/` assets untouched), ready for `bun run publish <slug>`.
 *
 *   bun run build:page <slug>
 */
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import { build } from 'vite'
import { Slug } from '../src/Model.ts'

const slug = process.argv[2]
if (slug === undefined || !Schema.is(Slug)(slug)) {
  throw new Error('Usage: bun run build:page <slug>')
}

const critDir = join(import.meta.dir, '..')
const srcDir = join(critDir, 'pages', `${slug}.src`)
const outDir = join(critDir, 'pages', slug)

if (!existsSync(join(srcDir, 'index.html'))) {
  throw new Error(`Missing ${srcDir}/index.html`)
}

const assetsDir = join(outDir, 'assets')
if (existsSync(assetsDir)) {
  for (const name of readdirSync(assetsDir)) {
    rmSync(join(assetsDir, name), { recursive: true, force: true })
  }
}

await build({
  configFile: false,
  root: srcDir,
  base: './',
  plugins: [tailwindcss()],
  build: {
    outDir,
    emptyOutDir: false,
    assetsDir: 'assets',
  },
})

console.log(`Built @effect/ui page pages/${slug}/ from pages/${slug}.src/`)
