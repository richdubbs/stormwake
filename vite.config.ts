/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { buildId } from './scripts/build-id.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: './',
  // The game and the host server must report the same id to play together (src/net/buildId.ts).
  define: { __BUILD_ID__: JSON.stringify(buildId(root)) },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  server: { port: 5173 },
  // Several tests need 3-4 s alone, so the 5 s default fails them on a busy machine. Speed limits are asserted inside the tests.
  test: { testTimeout: 30_000 },
});
