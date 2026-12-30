import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The test files are not part of tsconfig.json, so decorators are switched on here as well.
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
