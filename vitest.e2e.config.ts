import { defineConfig } from 'vitest/config';

// `pnpm test:e2e`: the real Pi (and omp, if installed) in a terminal. Slow, so it is
// kept out of `pnpm test`. Needs tmux.
export default defineConfig({
  test: {
    include: ['test/e2e/**/*.e2e.ts'],
    testTimeout: 60_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  },
});
