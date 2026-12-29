import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    hookTimeout: 30_000,   // az adatbázis újraépítése (minden migráció) terhelt gépen 10 mp-nél tovább tarthat
    include: ['tests/**/*.test.ts'], fileParallelism: false, testTimeout: 20000, env: { NODE_ENV: 'test', AI_MODE: 'api' },
  },
});
