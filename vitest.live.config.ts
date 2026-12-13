import { defineConfig } from 'vitest/config';

// `pnpm test:live`: a real voice conversation, spoken by the computer into a virtual
// microphone. It uses the OpenAI realtime API, so every run costs money, and it is
// not part of `pnpm check`, `pnpm test:e2e` or CI. See test/live/permissions.live.ts.
export default defineConfig({
  test: {
    include: ['test/live/**/*.live.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    retry: 0,
  },
});
