import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// ConvoCX Astryx scaffold — Vite config.
// Serves the branded PWA shell for the CON-828 product build.
// Dev proxy: /api + /ws -> local backend (mirrors the staging nginx proxy).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:3001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});