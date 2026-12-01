import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/src/**/*.test.{ts,tsx}', 'scripts/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['packages/rules/src/**', 'apps/server/src/**'],
      exclude: [
        '**/*.test.ts',
        '**/test-helpers.ts',
        // Test scaffolding, and the process entry point (it only wires the pieces together).
        'apps/server/src/test-server.ts',
        'apps/server/src/index.ts',
      ],
      thresholds: {
        // A scoring bug ruins a game, so the rules engine keeps full coverage.
        'packages/rules/src/**': { statements: 100, branches: 100, functions: 100, lines: 100 },
        // The server moves coins and holds the table, so it keeps a floor: raise it, never lower it.
        'apps/server/src/**': { statements: 90, branches: 85, functions: 90, lines: 90 },
      },
    },
  },
});
