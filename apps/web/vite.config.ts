import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

// Workspace packages export their TypeScript source under this condition, so the app compiles
// the model's source directly, with no build step for the model (B1).
const SOURCE_CONDITION = '@journeymapper/source';

// The local server's address (B33). The dev server forwards `/api` there.
const API_TARGET = 'http://127.0.0.1:4280';

export default defineConfig({
  // This folder, whatever the working directory, so `dist` always lands in apps/web.
  root: import.meta.dirname,
  plugins: [react()],
  resolve: {
    conditions: [SOURCE_CONDITION, ...defaultClientConditions],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      // `changeOrigin` sets Host to the server's own address, so its DNS-rebinding check passes.
      // The proxy pipes responses through as they arrive, and the server sends server-sent
      // events uncompressed, so live updates reach the page unbuffered.
      '/api': { target: API_TARGET, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
  },
});
