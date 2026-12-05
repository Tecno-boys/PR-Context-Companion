import { defineConfig } from 'vitest/config';

/**
 * Kept separate from unit/integration tests because Forge installation smoke
 * tests need an authenticated, deployed development environment.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/e2e/**/*.test.ts'],
    exclude: ['node_modules/**', 'dist/**'],
  },
});
