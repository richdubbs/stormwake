/**
 * Where the two secrets that outlive a typed join code may go.
 *  - A resume token takes a player's seat without the code, so it is stored under the URL of the server that issued it
 *    and is only ever sent back to that URL.
 *  - The host key is only ever sent to this machine. It is never stored.
 */
import type { MatchEnv } from './types';

const PREFIX = 'stormwake.mp.token ';
const TOKEN = /^[0-9a-f]{32}$/i;
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/**
 * 'ws://host[:port]/' or 'wss://host[:port]/' in the URL parser's canonical form, or null for anything that is not a
 * plain server address. The secure and the plain URL stay apart: a token goes back only the way it came.
 */
export function canonicalServerUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
    if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
    return u.hostname ? `${u.protocol}//${u.host}/` : null;
  } catch {
    return null;
  }
}

/** Whether a canonical server URL names this machine. */
export function isLocalServer(url: string): boolean {
  const canonical = canonicalServerUrl(url);
  return canonical !== null && LOCAL_HOSTS.includes(new URL(canonical).hostname);
}

/** The host key to send to this server: '' unless the server is on this machine. */
export function hostKeyFor(url: string, hostKey: string): string {
  return isLocalServer(url) ? hostKey.trim() : '';
}

/** Resume tokens, one per server URL. Storage may be unavailable; then nothing is remembered. */
export class TokenVault {
  constructor(private readonly store: MatchEnv['store']) {}

  /** The token issued by this server, or ''. `url` must be canonical. */
  get(url: string): string {
    try {
      const token = this.store.get(PREFIX + url);
      return token !== null && TOKEN.test(token) ? token : '';
    } catch {
      return '';
    }
  }

  set(url: string, token: string): void {
    try {
      this.store.set(PREFIX + url, token);
    } catch {
      // A reload will not resume the seat; the connection itself is unaffected.
    }
  }

  remove(url: string): void {
    try {
      this.store.remove(PREFIX + url);
    } catch {
      // As above.
    }
  }
}
