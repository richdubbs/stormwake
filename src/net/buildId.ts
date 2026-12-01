/**
 * Identifies the build. The host server and every browser must report the same one to play together.
 * Vite replaces __BUILD_ID__ (see scripts/build-id.mjs); anywhere it is not defined the id is 'dev'.
 */
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
