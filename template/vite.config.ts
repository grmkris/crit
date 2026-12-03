import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'web',
  base: '/',
  server: {
    host: '127.0.0.1',
    port: 5175,
    allowedHosts: ['.ts.net', 'localhost', '127.0.0.1'],
    proxy: {
      '/_crit': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/mcp': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/lib': { target: 'http://127.0.0.1:8787', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: '_crit/assets',
    manifest: true,
  },
  plugins: [tailwindcss()],
})
