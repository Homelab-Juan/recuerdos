import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local development uses one origin: Vite serves the app on :5173 and proxies
// /api to the Go server (default :8080; override with API_PROXY_TARGET when
// that port is taken). Production is a single Go origin (the Go binary embeds
// web/dist), so relative /api URLs work unchanged.
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': apiTarget,
    },
  },
  build: {
    outDir: 'dist',
  },
});
