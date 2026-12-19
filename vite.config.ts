import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const projectRoot = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ command }) => ({
  base: './',
  plugins: [
    react(),
    {
      name: 'tighten-built-csp',
      transformIndexHtml(html) {
        if (command !== 'build') return html
        // Strip Vite HMR dev server origins from built dist/index.html; packaged builds can also strip localhost API origins.
        let updated = html.replace(/\s+http:\/\/127\.0\.0\.1:5174\s+ws:\/\/127\.0\.0\.1:5174/g, '')
        if (process.env.KIOSK_PACKAGED_CSP === '1') {
          updated = updated.replace(/\s+http:\/\/127\.0\.0\.1:5000\s+http:\/\/localhost:5000/g, '')
        }
        return updated
      },
    },
  ],
  define: {
    __KIOSK_DEVELOPMENT__: JSON.stringify(command === 'serve'),
    __KIOSK_STT_DELAY_MS__: JSON.stringify(process.env.VITE_KIOSK_STT_DELAY_MS ?? ''),
    __KIOSK_TURN_SYNC_DELAY_MS__: JSON.stringify(process.env.VITE_KIOSK_TURN_SYNC_DELAY_MS ?? ''),
  },
  resolve: {
    alias: {
      '@': path.resolve(projectRoot, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.KIOSK_API_PROXY_TARGET || 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
      '/uploads': {
        target: process.env.KIOSK_API_PROXY_TARGET || 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
}))
