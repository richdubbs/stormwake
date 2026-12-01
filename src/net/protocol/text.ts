/**
 * Human-typed values: player names, the join code and the host address. Pure functions used by both sides.
 * Every input may be hostile. Each function checks the length first, and returns null instead of repairing bad input.
 */
import { RIVAL_NAMES } from '../../boats/boatCatalog';
import { PLAYER_PILOT } from '../../game/rivals';
import { CODE_ALPHABET, CODE_LENGTH, DEFAULT_PORT, NAME_MAX } from './constants';

/** A name as the server stores it. Anything that matches is also safe to render as a text node. */
export const NAME_PATTERN = new RegExp(`^[A-Za-z0-9 _.-]{1,${NAME_MAX}}$`);
const MAX_RAW_NAME = 256;

export function sanitizeName(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length > MAX_RAW_NAME) return null;
  const name = raw.normalize('NFKC').trim().replace(/ {2,}/g, ' ');
  return NAME_PATTERN.test(name) ? name : null;
}

/** Names no human may take as they are: the local player's label and the AI pilots. */
const RESERVED_NAMES: readonly string[] = [PLAYER_PILOT, ...RIVAL_NAMES];

/**
 * Adds a numeric suffix (within NAME_MAX characters) when the name is reserved or already taken, ignoring case.
 * `taken` holds the other players' names; 'YOU' and the rival names are always treated as taken.
 */
export function uniqueName(name: string, taken: readonly string[]): string {
  const used = new Set<string>();
  for (const other of RESERVED_NAMES) used.add(other.toLowerCase());
  for (const other of taken) used.add(other.toLowerCase());
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) {
    const suffix = String(n);
    candidate = name.slice(0, NAME_MAX - suffix.length).trimEnd() + suffix;
  }
  return candidate;
}

const MAX_RAW_CODE = 64;

/** Crockford base32 as people type it. Returns the CODE_LENGTH canonical characters, or null. */
export function normalizeCode(raw: string): string | null {
  // ASCII is checked before upper-casing: some other letters upper-case into ASCII ones.
  if (typeof raw !== 'string' || raw.length > MAX_RAW_CODE || !/^[A-Za-z0-9\s-]*$/.test(raw)) return null;
  const code = raw.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** XXXX-XXXX for display. Anything that is not a full code is returned unchanged. */
export function formatCode(code: string): string {
  return code.length === CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

const MAX_RAW_ADDRESS = 300;
const MAX_HOSTNAME = 253;
const LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;
/** A last label like this makes a URL parser read the whole host as an IPv4 address. */
const NUMERIC_LABEL = /^(?:\d+|0x[0-9a-f]*)$/;
const OCTET = /^(?:0|[1-9]\d{0,2})$/;

/** A host name or a plain dotted-quad IPv4 address, lower-cased. Short, octal and hex IPv4 forms are refused. */
function readHostName(text: string): string | null {
  const host = text.toLowerCase();
  const body = host.endsWith('.') ? host.slice(0, -1) : host;
  if (body.length === 0 || body.length > MAX_HOSTNAME) return null;
  const labels = body.split('.');
  if (!labels.every((label) => LABEL.test(label))) return null;
  if (NUMERIC_LABEL.test(labels[labels.length - 1]!)) {
    const dottedQuad = body === host && labels.length === 4
      && labels.every((label) => OCTET.test(label) && Number(label) <= 255);
    if (!dottedQuad) return null;
  }
  return host;
}

/** An IPv6 address without brackets, returned bracketed in the URL parser's canonical form. Zone ids are refused. */
function readIPv6(text: string): string | null {
  if (!/^[0-9A-Fa-f:.]{2,45}$/.test(text)) return null;
  try {
    return new URL(`ws://[${text}]/`).hostname;
  } catch {
    return null;
  }
}

/** Reads host, host:port, IPv4[:port], [v6][:port] or a bare v6 address. `host` is bracketed for IPv6. */
function readHostPort(text: string, defaultPort: number): { host: string; port: number } | null {
  // An allow-list: it also rejects schemes with '//', '/', '\', '@', '?', '#', '%' and inner whitespace.
  if (!/^[A-Za-z0-9._:[\]-]+$/.test(text)) return null;

  let host: string | null;
  let portText: string | undefined;
  const colon = text.indexOf(':');
  if (text.startsWith('[')) {
    const match = /^\[([^[\]]*)\](?::([^:[\]]*))?$/.exec(text);
    if (!match) return null;
    host = readIPv6(match[1]!);
    portText = match[2];
  } else if (colon < 0) {
    host = readHostName(text);
  } else if (text.indexOf(':', colon + 1) < 0) {
    host = readHostName(text.slice(0, colon));
    portText = text.slice(colon + 1);
  } else {
    host = readIPv6(text);
  }
  if (host === null) return null;
  if (portText !== undefined && !/^\d{1,5}$/.test(portText)) return null;
  const port = portText === undefined ? defaultPort : Number(portText);
  return port < 1 || port > 65535 ? null : { host, port };
}

/** The WebSocket URL of a host and port that have been read, or null if a URL parser reads another host from it. */
function socketUrl(scheme: 'ws' | 'wss', host: string, port: number): string | null {
  const url = `${scheme}://${host}:${port}/`;
  try {
    // The browser must read the same host that is shown to the player.
    return new URL(url).hostname === host ? url : null;
  } catch {
    return null;
  }
}

/**
 * host, host:port, IPv4[:port], [v6][:port] or a bare v6 address. The port defaults to DEFAULT_PORT.
 * `host` is bracketed for IPv6, as in URL.hostname.
 */
export function parseAddress(raw: string): { url: string; host: string; port: number } | null {
  if (typeof raw !== 'string' || raw.length > MAX_RAW_ADDRESS) return null;
  const parts = readHostPort(raw.trim(), DEFAULT_PORT);
  const url = parts && socketUrl('ws', parts.host, parts.port);
  return url ? { url, host: parts!.host, port: parts!.port } : null;
}

/** The only schemes a lobby address may name, with at most a final slash: the server answers nothing but '/'. */
const LOBBY_URL = /^(wss?):\/\/([^/]*)\/?$/i;
const TLS_PORT = 443;

/**
 * A lobby server's address: wss://host[:port][/] (port 443 unless given), ws://host[:port][/], or any form that
 * parseAddress takes (those two with DEFAULT_PORT). No other scheme, and no path, query or user name.
 */
export function parseLobbyAddress(raw: string): { url: string; host: string; port: number; secure: boolean } | null {
  if (typeof raw !== 'string' || raw.length > MAX_RAW_ADDRESS) return null;
  let text = raw.trim();
  let secure = false;
  const withScheme = LOBBY_URL.exec(text);
  if (withScheme) {
    secure = withScheme[1]!.toLowerCase() === 'wss';
    text = withScheme[2]!;
  }
  const parts = readHostPort(text, secure ? TLS_PORT : DEFAULT_PORT);
  const url = parts && socketUrl(secure ? 'wss' : 'ws', parts.host, parts.port);
  return url ? { url, host: parts!.host, port: parts!.port, secure } : null;
}
