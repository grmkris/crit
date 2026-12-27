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
import { build, type Plugin } from 'vite'
import { projectDir } from '../project.ts'
import { Slug } from '../src/Model.ts'

const slug = process.argv[2]
if (slug === undefined || !Schema.is(Slug)(slug)) {
  throw new Error('Usage: bun run build:page <slug>')
}

const critDir = join(import.meta.dir, '..')
const srcDir = join(projectDir, 'pages', `${slug}.src`)
const outDir = join(projectDir, 'pages', slug)

/** A page's packages come from crit, so a page never bundles a second copy of Effect. */
const packagesFromCrit: Plugin = {
  name: 'crit-packages',
  enforce: 'pre',
  resolveId(id, importer) {
    if (importer?.startsWith(srcDir) !== true || !/^@?[a-z]/u.test(id)) return null
    return this.resolve(id, join(critDir, 'package.json'), { skipSelf: true })
  },
}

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
  // `../../web/src/` in a page is crit's own web source, wherever the project's folder is.
  resolve: { alias: [{ find: /^(?:\.\.\/)+web\/src\//u, replacement: `${join(critDir, 'web', 'src')}/` }] },
  plugins: [packagesFromCrit, tailwindcss()],
  build: {
    outDir,
    emptyOutDir: false,
    assetsDir: 'assets',
  },
})

console.log(`Built @effect/ui page pages/${slug}/ from pages/${slug}.src/`)
