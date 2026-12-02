/**
 * Builds the client messages whose values are computed or typed. The host treats a message with any value out of range
 * as a protocol error and drops the connection (and NaN or Infinity travel as null), so every number is brought into
 * range here. A builder returns null when there is nothing honest to send: an id that does not exist is not turned into
 * a different one, and a hit made of NaN is not sent at all.
 */
import type { BoatId, PlayableTrackId } from '../../core/types';
import { BOAT_IDS, MAX_LAPS, MIN_LAPS, PROTOCOL, SLOTS, TRACK_IDS } from '../protocol/constants';
import type { BumpData, ClaimKind, ClientMessage, LiveryIndex, SmashData } from '../protocol/messages';
import { normalizeCode, sanitizeName } from '../protocol/text';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';

type Message<K extends ClientMessage['t']> = Extract<ClientMessage, { t: K }>;

const ID_MAX = 0x7fffffff;
const TICK_MAX = 200000;
const INDEX_MAX = 255;
const TIME_MAX = 700;
const RTT_MAX = 9999;
const CLOCK_MAX = 1e15;
const XZ_MAX = 20000;
const Y_MIN = -500, Y_MAX = 2000;
const UNIT_MAX = 1.01;
const DELTA_V_MAX = 12;
const DELTA_YAW_MAX = 3;
const SECRET = /^[0-9a-f]{32}$/i;

/** NaN becomes `min`; infinities go to the nearer limit; -0 becomes 0. */
const clamp = (v: number, min: number, max: number): number => (v >= min ? (v <= max ? v + 0 : max) : min);
const clampInt = (v: number, min: number, max: number): number => clamp(Math.round(v), min, max);
const isIndex = (v: number, max: number): boolean => Number.isInteger(v) && v >= 0 && v <= max;
const anyNaN = (...values: number[]): boolean => values.some((v) => Number.isNaN(v));

export interface HelloFields {
  build: string; code: string; hostKey: string; resume: string; name: string; keepRace: boolean;
}

export function helloMessage(f: HelloFields): Message<'hello'> {
  const hostKey = f.hostKey.trim();
  return {
    t: 'hello',
    proto: PROTOCOL,
    build: f.build.replace(/[^\x20-\x7e]/g, '?').slice(0, 32),
    code: normalizeCode(f.code) ?? '',
    hostKey: SECRET.test(hostKey) ? hostKey : '',
    resume: SECRET.test(f.resume) ? f.resume : '',
    // A name the host cannot accept is sent as typed, so that the answer says so.
    name: sanitizeName(f.name) ?? f.name.slice(0, 64),
    keepRace: f.keepRace,
  };
}

export function pingMessage(id: number, localMs: number, rttMs: number): Message<'ping'> {
  return { t: 'ping', id: clampInt(id, 0, ID_MAX), c: clamp(localMs, 0, CLOCK_MAX), rtt: clampInt(rttMs, 0, RTT_MAX) };
}

export function pickMessage(boat: BoatId, livery: LiveryIndex, gold: boolean): Message<'pick'> | null {
  if (!BOAT_IDS.includes(boat)) return null;
  return { t: 'pick', boat, livery: clampInt(livery, 0, 2) as LiveryIndex, gold: gold === true };
}

export function setupMessage(track: PlayableTrackId, laps: number): Message<'setup'> | null {
  // A course can have a layout before the protocol names it, and a protocol id before the course is playable.
  const online = TRACK_IDS.find((id) => id === track);
  if (online === undefined || TRACK_BY_ID[online].playable !== true || Number.isNaN(laps)) return null;
  return { t: 'setup', track: online, laps: clampInt(laps, MIN_LAPS, MAX_LAPS) };
}

export function kickMessage(pid: number): Message<'kick'> | null {
  return Number.isInteger(pid) && pid >= 1 && pid <= ID_MAX ? { t: 'kick', pid } : null;
}

export function claimMessage(raceId: number, kind: ClaimKind, index: number, tick: number): Message<'claim'> | null {
  if (!isIndex(index, INDEX_MAX) || Number.isNaN(tick)) return null;
  return { t: 'claim', raceId, kind, index, tick: clampInt(tick, 0, TICK_MAX) };
}

export function smashMessage(raceId: number, to: number, d: SmashData): Message<'smash'> | null {
  if (!isIndex(to, SLOTS - 1) || anyNaN(d.tick, d.k, d.rx, d.rz, d.x, d.y, d.z)) return null;
  let rx = clamp(d.rx, -UNIT_MAX, UNIT_MAX);
  let rz = clamp(d.rz, -UNIT_MAX, UNIT_MAX);
  // (rx, rz) is a direction, and the host holds its length, not just each part, to 1.01.
  const length = Math.hypot(rx, rz);
  if (length > UNIT_MAX) {
    rx /= length;
    rz /= length;
  }
  return {
    t: 'smash', raceId, to, tick: clampInt(d.tick, 0, TICK_MAX), k: clamp(d.k, 0, 1), side: d.side < 0 ? -1 : 1, rx, rz,
    x: clamp(d.x, -XZ_MAX, XZ_MAX), y: clamp(d.y, Y_MIN, Y_MAX), z: clamp(d.z, -XZ_MAX, XZ_MAX),
  };
}

export function bumpMessage(raceId: number, to: number, d: BumpData): Message<'bump'> | null {
  if (!isIndex(to, SLOTS - 1) || anyNaN(d.tick, d.dvx, d.dvz, d.dyaw, d.x, d.y, d.z)) return null;
  return {
    t: 'bump', raceId, to, tick: clampInt(d.tick, 0, TICK_MAX),
    dvx: clamp(d.dvx, -DELTA_V_MAX, DELTA_V_MAX), dvz: clamp(d.dvz, -DELTA_V_MAX, DELTA_V_MAX),
    dyaw: clamp(d.dyaw, -DELTA_YAW_MAX, DELTA_YAW_MAX),
    x: clamp(d.x, -XZ_MAX, XZ_MAX), y: clamp(d.y, Y_MIN, Y_MAX), z: clamp(d.z, -XZ_MAX, XZ_MAX),
  };
}

export function finishMessage(raceId: number, time: number, best: number): Message<'finish'> | null {
  if (!Number.isFinite(time)) return null;
  return { t: 'finish', raceId, time: clamp(time, 0, TIME_MAX), best: clamp(best, 0, TIME_MAX) };
}
