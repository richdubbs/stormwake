/**
 * Pure logic of the online screens (host or join, lobby, race menu, in-race tags). No DOM: covered by
 * tests/uiNet.test.ts. Names that arrive from other players are only ever placed in text nodes by the screens.
 */
import { BOAT_BY_ID, CHAMPION_GOLD } from '../../boats/boatCatalog';
import type { BoatId, PlayableTrackId } from '../../core/types';
import { DEFAULT_PORT, MAX_GUESTS, MAX_LAPS, MIN_LAPS, NAME_MAX, TRACK_IDS } from '../../net/protocol/constants';
import type { HostInfo, PlayerInfo } from '../../net/protocol/messages';
import { formatCode, normalizeCode, parseAddress, sanitizeName } from '../../net/protocol/text';
import type { ConnectForm, LobbyView } from '../../net/uiTypes';
import { TRACKS, TRACK_BY_ID } from '../../tracks/trackCatalog';

/** The host plays through its own server on this PC. */
export const HOST_ADDRESS = `localhost:${DEFAULT_PORT}`;
export const MAX_PLAYERS = MAX_GUESTS + 1;

export type ConnectMode = ConnectForm['mode'];
export type ConnectField = 'name' | 'address' | 'code' | 'hostKey';

/** The text fields of each tab, in the order Enter walks them; Enter in the last one connects. */
export const FIELD_ORDER: Readonly<Record<ConnectMode, readonly ConnectField[]>> = {
  join: ['name', 'address', 'code'],
  host: ['name', 'hostKey'],
};

export const CONNECT_ERRORS: Readonly<Record<ConnectField, string>> = {
  name: `Enter your name: letters, numbers, spaces, dots, dashes or underscores (up to ${NAME_MAX}).`,
  address: `Enter the host's address, for example 192.168.1.20 or 100.101.102.103 (port ${DEFAULT_PORT} is assumed).`,
  code: 'Enter the 8-character join code shown on the host’s screen.',
  hostKey: 'The host key is missing. Start the game with Host STORMWAKE.cmd on this PC.',
};

export type ConnectCheck =
  | { readonly ok: true; readonly form: ConnectForm }
  | { readonly ok: false; readonly field: ConnectField; readonly message: string };

const fail = (field: ConnectField): ConnectCheck => ({ ok: false, field, message: CONNECT_ERRORS[field] });

/**
 * Checks a typed form before it goes to the app. The accepted form is clean: a sanitised name, the canonical code,
 * and nothing that belongs to the other tab (a guest sends no host key; the host sends no code).
 */
export function checkConnect(f: ConnectForm): ConnectCheck {
  const name = sanitizeName(f.name);
  if (name === null) return fail('name');
  if (f.mode === 'host') {
    const hostKey = f.hostKey.trim();
    if (hostKey === '') return fail('hostKey');
    return { ok: true, form: { mode: 'host', name, address: HOST_ADDRESS, code: '', hostKey } };
  }
  const address = f.address.trim();
  if (parseAddress(address) === null) return fail('address');
  const code = normalizeCode(f.code);
  if (code === null) return fail('code');
  return { ok: true, form: { mode: 'join', name, address, code, hostKey: '' } };
}

// ───────────────────────────── lobby ─────────────────────────────

export type PlayerTone = 'ready' | 'waiting' | 'away' | 'lost';
export interface PlayerStatus { readonly text: string; readonly tone: PlayerTone }

export function playerStatus(p: Pick<PlayerInfo, 'connected' | 'away' | 'ready'>): PlayerStatus {
  if (!p.connected) return { text: 'DISCONNECTED', tone: 'lost' };
  if (p.away) return { text: 'AWAY', tone: 'away' };
  return p.ready ? { text: 'READY', tone: 'ready' } : { text: 'NOT READY', tone: 'waiting' };
}

export function pingText(rttMs: number): string {
  return Number.isFinite(rttMs) && rttMs > 0 ? `${Math.min(9999, Math.round(rttMs))} ms` : '—';
}

export function craftName(boat: BoatId): string {
  return BOAT_BY_ID[boat]?.name ?? String(boat);
}

export function liveryColour(boat: BoatId, livery: number, gold: boolean): string {
  if (gold) return CHAMPION_GOLD.primary;
  const spec = BOAT_BY_ID[boat];
  return spec?.liveries[livery]?.primary ?? spec?.liveries[0].primary ?? '#ffffff';
}

/** Courses a host can pick: the playable ones (catalog order) that the network protocol names. */
export const onlineCourses = (): readonly PlayableTrackId[] =>
  TRACKS.filter((t) => t.playable && (TRACK_IDS as readonly string[]).includes(t.id)).map((t) => t.id as PlayableTrackId);
export const courseName = (track: PlayableTrackId): string => TRACK_BY_ID[track]?.name ?? String(track);
/** One word for a segmented control: "SOLARIS", "IRONVALE". */
export const courseShortName = (track: PlayableTrackId): string => courseName(track).split(' ')[0]!;

export const LAP_CHOICES: readonly number[] = Array.from({ length: MAX_LAPS - MIN_LAPS + 1 }, (_, i) => MIN_LAPS + i);
export function clampLaps(laps: number): number {
  if (!Number.isFinite(laps)) return MIN_LAPS;
  return Math.max(MIN_LAPS, Math.min(MAX_LAPS, Math.round(laps)));
}
export const lapsText = (laps: number): string => `${laps} ${laps === 1 ? 'LAP' : 'LAPS'}`;

export function aiText(count: number): string {
  const n = Math.max(0, Math.round(count) || 0);
  return n === 0 ? 'No AI rivals' : `+ ${n} AI ${n === 1 ? 'rival' : 'rivals'}`;
}

/** The app's own message wins (reconnecting, kicked...); otherwise say when the lobby cannot start yet. */
export function lobbyBanner(v: Pick<LobbyView, 'banner' | 'lobby'>): string {
  if (v.banner !== '') return v.banner;
  return v.lobby.phase === 'lobby' ? '' : 'A race is in progress. You will join the next one.';
}

export interface InviteView {
  readonly code: string; // XXXX-XXXX
  readonly addresses: readonly string[];
  readonly note: string;
}

export function inviteView(info: HostInfo): InviteView {
  const suffix = info.port === DEFAULT_PORT ? '' : `:${info.port}`;
  const addresses = info.addresses.map((a) => (suffix && a.includes(':') ? `[${a}]${suffix}` : `${a}${suffix}`));
  return {
    code: formatCode(info.code),
    addresses,
    note: addresses.length > 0
      ? `Send your friend one address and the code. Port ${info.port}.`
      : 'This server only listens on this PC. Start it with Host STORMWAKE.cmd to let a friend join.',
  };
}

// ───────────────────────────── in-race overlay ─────────────────────────────

/** CSS px in the #ui host -> reference px on the scaled stage, snapped to half a pixel so tiny jitter writes nothing. */
export function stagePos(cssPx: number, stageScale: number): number {
  return Math.round((cssPx / (stageScale > 0 ? stageScale : 1)) * 2) / 2;
}
