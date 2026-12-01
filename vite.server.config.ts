/**
 * Bundles the host server into one file, dist-server/stormwake-server.mjs, with ws and the game code it needs inside:
 * the host needs Node and nothing else. The build id is defined as it is for the game, so the two can be compared.
 */
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { buildId } from './scripts/build-id.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
/** ws loads these native helpers only if they are installed, and works without them. */
const OPTIONAL = ['bufferutil', 'utf-8-validate'];

export default defineConfig({
  root,
  publicDir: false,
  define: { __BUILD_ID__: JSON.stringify(buildId(root)) },
  ssr: { noExternal: true, external: OPTIONAL },
  build: {
    ssr: 'server/main.ts',
    outDir: 'dist-server',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rolldownOptions: {
      external: [...builtinModules, /^node:/, ...OPTIONAL],
      output: { format: 'es', entryFileNames: 'stormwake-server.mjs', codeSplitting: false },
    },
  },
});
