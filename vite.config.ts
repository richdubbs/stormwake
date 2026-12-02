/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { buildId } from './scripts/build-id.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));

// The lobby server the game offers by default (src/net/client/lobbyDefault.ts). No lobby server exists yet: empty.
const lobbyUrl = process.env.STORMWAKE_LOBBY_URL ?? '';
if (lobbyUrl !== '' && !/^wss?:\/\/[A-Za-z0-9._:[\]-]+\/?$/.test(lobbyUrl)) {
  throw new Error('STORMWAKE_LOBBY_URL must be a ws:// or wss:// address with no path, such as wss://lobby.example.com');
}

export default defineConfig({
  base: './',
  // The game and the host server must report the same id to play together (src/net/buildId.ts).
  define: { __BUILD_ID__: JSON.stringify(buildId(root)), __LOBBY_URL__: JSON.stringify(lobbyUrl) },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  server: { port: 5173 },
  // Several tests need 3-4 s alone, so the 5 s default fails them on a busy machine. Speed limits are asserted inside the tests.
  test: { testTimeout: 30_000 },
});
