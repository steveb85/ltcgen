import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The web app imports the workspace core by package name; point it at the
// TypeScript source so tests do not need a prior build.
const ltcgenSource = fileURLToPath(new URL('./packages/ltcgen/src/index.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      ltcgen: ltcgenSource,
    },
  },
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'worker/**/*.test.ts',
      'apps/web/src/lib/**/*.test.ts',
    ],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/ltcgen/src/**/*.ts', 'worker/index.ts', 'apps/web/src/lib/**/*.ts'],
      exclude: ['**/*.test.ts', 'packages/ltcgen/src/cli.ts'],
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});
