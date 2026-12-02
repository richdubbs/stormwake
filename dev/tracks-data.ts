/**
 * Layout metadata for the tracks harness: SECTORS / LANDMARKS exported by src/tracks/layouts/<track>.ts.
 * The export shapes are authored by another agent, so everything here is duck-typed and tolerant: a missing
 * export simply yields an empty list (the harness then falls back to evenly spaced `s:` views).
 */
import * as solarisMod from '../src/tracks/layouts/solaris';
import * as ironvaleMod from '../src/tracks/layouts/ironvale';
import * as synesthesiaMod from '../src/tracks/layouts/synesthesia';
import * as frostmawMod from '../src/tracks/layouts/frostmaw';
import * as kowloonMod from '../src/tracks/layouts/kowloon';
import * as calderaMod from '../src/tracks/layouts/caldera';
import type { PlayableTrackId } from '../src/core/types';

export interface SectorInfo {
  name: string;
  branch: number;
  s0: number;
  s1: number;
  raw: unknown;
}

export interface CamHint {
  px: number; py: number; pz: number;
  tx: number; ty: number; tz: number;
}

export interface LandmarkInfo {
  name: string;
  branch: number | null;
  s: number;
  u: number;
  h: number;
  /** Absolute world position when the landmark is given as x/y/z instead of a track position. */
  pos: { x: number; y: number; z: number } | null;
  /** Standoff distance override. */
  dist: number | null;
  cam: CamHint | null;
  raw: unknown;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(o: Rec, names: readonly string[]): number | null {
  for (const n of names) {
    const v = o[n];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

function str(o: Rec, names: readonly string[]): string | null {
  for (const n of names) {
    const v = o[n];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return null;
}

/** Turn an array / record / Map of entries into [key, value] pairs. */
function entries(raw: unknown): [string, unknown][] {
  if (Array.isArray(raw)) return raw.map((v, i) => [String(i), v]);
  if (raw instanceof Map) return [...raw.entries()].map(([k, v]) => [String(k), v]);
  if (isRec(raw)) return Object.entries(raw);
  return [];
}

function pair(v: unknown): [number, number] | null {
  if (Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number') return [v[0], v[1]];
  return null;
}

function parseSector(key: string, v: unknown): SectorInfo | null {
  if (Array.isArray(v)) {
    // [name, s0, s1] or [s0, s1]
    if (typeof v[0] === 'string' && typeof v[1] === 'number' && typeof v[2] === 'number') {
      return { name: v[0], branch: 0, s0: v[1], s1: v[2], raw: v };
    }
    const p = pair(v);
    return p ? { name: key, branch: 0, s0: p[0], s1: p[1], raw: v } : null;
  }
  if (!isRec(v)) return null;
  const name = str(v, ['name', 'id', 'key', 'label', 'title']) ?? key;
  let s0 = num(v, ['s0', 'start', 'from', 'startS', 'mainS0', 'begin', 'a']);
  let s1 = num(v, ['s1', 'end', 'to', 'endS', 'mainS1', 'b', 'stop']);
  const range = pair(v.range) ?? pair(v.s) ?? pair(v.mainS) ?? pair(v.span);
  if (range) { s0 ??= range[0]; s1 ??= range[1]; }
  if (s0 === null) return null;
  if (s1 === null) {
    const len = num(v, ['length', 'len']);
    s1 = len !== null ? s0 + len : s0 + 200;
  }
  return { name, branch: num(v, ['branch', 'b']) ?? 0, s0, s1, raw: v };
}

function parseHint(v: unknown): CamHint | null {
  if (!isRec(v)) return null;
  const p = isRec(v.position) ? v.position : isRec(v.pos) ? v.pos : null;
  const t = isRec(v.target) ? v.target : isRec(v.look) ? v.look : null;
  if (!p || !t) return null;
  const px = num(p, ['x']); const py = num(p, ['y']); const pz = num(p, ['z']);
  const tx = num(t, ['x']); const ty = num(t, ['y']); const tz = num(t, ['z']);
  if (px === null || py === null || pz === null || tx === null || ty === null || tz === null) return null;
  return { px, py, pz, tx, ty, tz };
}

function parseLandmark(key: string, v: unknown): LandmarkInfo | null {
  if (!isRec(v)) return null;
  const name = str(v, ['name', 'id', 'key', 'label', 'title']) ?? key;
  const nested = isRec(v.at) ? v.at : isRec(v.track) ? v.track : isRec(v.trackPos) ? v.trackPos : v;
  const s = num(nested, ['s', 'mainS', 'dist', 'distance']);
  const x = num(v, ['x']); const y = num(v, ['y']); const z = num(v, ['z']);
  const pos = isRec(v.pos) ? v.pos : isRec(v.position) ? v.position : null;
  const px = pos ? num(pos, ['x']) : x;
  const py = pos ? num(pos, ['y']) : y;
  const pz = pos ? num(pos, ['z']) : z;
  const hasXYZ = px !== null && pz !== null;
  if (s === null && !hasXYZ) return null;
  return {
    name,
    branch: num(nested, ['branch', 'b']),
    s: s ?? 0,
    u: num(nested, ['u']) ?? 0,
    h: num(nested, ['h']) ?? 0,
    pos: hasXYZ ? { x: px, y: py ?? 0, z: pz } : null,
    dist: num(v, ['standoff', 'viewDist', 'camDist']),
    cam: parseHint(v.cam) ?? parseHint(v.camera) ?? parseHint(v.view),
    raw: v,
  };
}

export const parseSectors = (raw: unknown): SectorInfo[] =>
  entries(raw).map(([k, v]) => parseSector(k, v)).filter((x): x is SectorInfo => x !== null);
export const parseLandmarks = (raw: unknown): LandmarkInfo[] =>
  entries(raw).map(([k, v]) => parseLandmark(k, v)).filter((x): x is LandmarkInfo => x !== null);

export interface TrackMeta {
  sectors: SectorInfo[];
  landmarks: LandmarkInfo[];
  /** Names of the module exports that were used (for the HUD / debugging). */
  sectorExport: string | null;
  landmarkExport: string | null;
}

export function loadMeta(id: PlayableTrackId): TrackMeta {
  const mods: Readonly<Record<PlayableTrackId, unknown>> = {
    solaris: solarisMod, ironvale: ironvaleMod, synesthesia: synesthesiaMod,
    frostmaw: frostmawMod, kowloon: kowloonMod, caldera: calderaMod,
  };
  const mod = mods[id] as Rec;
  const secKey = Object.keys(mod).find((k) => /sectors?$/i.test(k)) ?? null;
  const lmKey = Object.keys(mod).find((k) => /landmarks?$/i.test(k)) ?? null;
  const sectors: SectorInfo[] = [];
  const landmarks: LandmarkInfo[] = [];
  if (secKey) sectors.push(...parseSectors(mod[secKey]));
  if (lmKey) landmarks.push(...parseLandmarks(mod[lmKey]));
  return { sectors, landmarks, sectorExport: secKey, landmarkExport: lmKey };
}

export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const compact = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Find by exact name, separator/case-insensitive name, substring of that, or numeric index. */
export function findByName<T extends { name: string }>(list: readonly T[], key: string): T | null {
  const idx = /^\d+$/.test(key) ? Number(key) : -1;
  if (idx >= 0 && idx < list.length) return list[idx]!;
  const k = compact(key);
  return list.find((e) => e.name === key) ?? list.find((e) => compact(e.name) === k)
    ?? list.find((e) => compact(e.name).includes(k)) ?? null;
}
