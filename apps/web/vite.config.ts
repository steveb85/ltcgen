import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// The web app consumes the workspace core straight from source so the build
// never depends on a previously built dist/ directory.
const ltcgenSource = fileURLToPath(new URL('../../packages/ltcgen/src/index.ts', import.meta.url));

export default defineConfig({
  plugins: [svelte()],
  resolve: {
    alias: {
      ltcgen: ltcgenSource,
    },
  },
  server: {
    fs: {
      allow: [fileURLToPath(new URL('../..', import.meta.url))],
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
