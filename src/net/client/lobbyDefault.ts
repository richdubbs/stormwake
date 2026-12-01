/**
 * The lobby server that "Quick race" uses when the player has typed none. It is empty unless the build was given one in
 * STORMWAKE_LOBBY_URL (vite.config.ts). The value comes from outside src/, so setting it does not change the build id:
 * a game built with an address still matches a lobby server built from the same source without one.
 */
export const DEFAULT_LOBBY_URL: string = typeof __LOBBY_URL__ === 'string' ? __LOBBY_URL__ : '';
