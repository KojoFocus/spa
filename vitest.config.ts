import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Normalise the drive-letter case on Windows: a mismatch (F: vs f:) loads two copies of vitest.
const root = path.resolve('.').replace(/^[a-z]:/, (d) => d.toUpperCase());

export default defineConfig({
  root,
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
