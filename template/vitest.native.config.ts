import reylo from 'reylo/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [reylo()],
  test: {
    include: ['test/**/*.native.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
})
