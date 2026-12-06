import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function cloudflareRocketLoaderFix() {
  return {
    name: 'cloudflare-rocket-loader-fix',
    transformIndexHtml(html: string) {
      return html.replace(/<script\s/g, '<script data-cfasync="false" ');
    },
  };
}

export default defineConfig({
  plugins: [react(), cloudflareRocketLoaderFix()],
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
