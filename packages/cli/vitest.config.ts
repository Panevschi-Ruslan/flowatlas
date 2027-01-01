import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Several tests read the multi-repo fixture graph, which is generated and
    // therefore not committed. Build it once if the checkout has none.
    globalSetup: ['../../scripts/fixture-graph.mjs'],
    // The fixtures sit in this repository's own checkout: what it last fetched is
    // no part of an answer a test compares (P414). Tests of it turn it back on.
    // Git on Windows writes CRLF into what it checks out, and the tests edit and
    // compare text written with LF.
    env: { FLOWATLAS_UPSTREAM: 'off', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'false' },
  },
  resolve: {
    alias: {
      '@flowatlas/core': fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
    },
  },
});
