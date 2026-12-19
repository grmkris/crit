import { defineConfig } from 'oxfmt'

export default defineConfig({
  singleQuote: true,
  semi: false,
  printWidth: 120,
  ignorePatterns: [
    'bun.lock',
    '**/dist/**',
    '**/.alchemy/**',
    '**/.wrangler/**',
    '**/.local/**',
    '**/reylo/**',
    '**/migrations/**',
    'docs/**',
    'template/src/lib/comments.js',
    'references/**',
    'template/pages/**',
    '.agents/**',
    '.claude/**',
  ],
})
