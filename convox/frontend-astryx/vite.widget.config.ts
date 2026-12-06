// ConvoCX web chat widget — separate library build (FR-3.2.1)
// Produces a self-contained IIFE bundle the embed script references:
//   dist/widget/widget.js  (window.ConvoCXWidget)
//   dist/widget/widget.css  (inlined into the shadow root at runtime)
// The main app build (vite.config.ts) stays untouched.
import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  build: {
    outDir: 'dist/widget',
    emptyOutDir: true,
    sourcemap: true,
    lib: {
      entry: resolve(__dirname, 'src/widget/index.ts'),
      name: 'ConvoCXWidget',
      formats: ['iife'],
      fileName: () => 'widget.js',
      cssFileName: 'widget',
    },
  },
});