import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 20000,
    fileParallelism: false,
    coverage: { provider: 'v8', include: ['src/**'], thresholds: { lines: 70, statements: 70 } },
  },
});
