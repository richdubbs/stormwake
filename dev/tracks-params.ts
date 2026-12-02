/**
 * URL / __setParams parameter table for the tracks harness. The TYPE of each parameter is the type of its
 * default value; strings are coerced ("1"/"true"/"on" -> true), numbers parsed. Keep dev/tracks-README.md in sync.
 */
import type { EventMode, PlayableTrackId, QualityPreset } from '../src/core/types';

export const DEFAULTS = {
  // scene
  track: 'solaris' as PlayableTrackId,
  quality: 'high' as QualityPreset,
  materials: 'flat', // flat | forge (src/rendering/ProceduralPBRForge.ts when it exists)
  shadows: false,
  hud: true,
  world: true, // false -> runtime.update(..., null) like a menu backdrop
  // camera
  view: 'overview',
  back: 40, up: 12, side: 0, look: 60, lookUp: 1.5, dist: 90, alt: 0, tilt: 0, t: 0,
  fov: 0, // 0 = per-view default (overview 40, everything else 62)
  near: 0.5, far: 9000,
  // world state
  mode: 'arcade' as EventMode,
  lap: 1,
  cat: -1, catT: 0.5, catPhase: 1,
  gate: 1, gateAuto: false,
  time: 60, run: false, live: false,
  destroyed: false, taken: false, hazardsGone: false,
  // look
  bob: true, // stand-in water ripple (false = dead flat surface)
  water: true, waterAlpha: 0.8,
  fog: -1, // fog distance multiplier; -1 = auto (1, but 0 = off for overview); 0 = off
  exp: 1, sun: 1, amb: -1, // amb: hemisphere ambient multiplier; -1 = auto (2 calm, 3.5 storm)
  sea: 'auto', // sea: auto | off | <y>
  pr: 1, warm: 4,
};

export type Params = typeof DEFAULTS;
export type ParamKey = keyof Params;

/** Changing any of these needs the scenery runtime / renderer state to be rebuilt. */
export const REBUILD_KEYS: readonly ParamKey[] = ['track', 'quality', 'materials', 'shadows', 'pr', 'sea', 'water', 'waterAlpha', 'amb'];

const TRACKS: readonly string[] = ['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera', 'synesthesia'];
const QUALITIES: readonly string[] = ['ultra', 'high', 'medium', 'low'];
const MODES: readonly string[] = ['arcade', 'slalom', 'gauntlet'];

export function createParams(): Params {
  return { ...DEFAULTS };
}

const truthy = (raw: unknown): boolean => {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const s = String(raw).toLowerCase();
  return !(s === '0' || s === 'false' || s === 'off' || s === 'no' || s === '');
};

/** Set one parameter with coercion. Returns false (and warns) for unknown keys or bad values. */
export function setParam(p: Params, key: string, raw: unknown): boolean {
  if (!(key in DEFAULTS)) {
    console.warn(`[tracks] unknown parameter "${key}"`);
    return false;
  }
  const k = key as ParamKey;
  const def = DEFAULTS[k];
  const target = p as unknown as Record<string, unknown>;
  if (typeof def === 'number') {
    const v = Number(raw);
    if (!Number.isFinite(v)) {
      // gate=auto is a convenience alias
      if (k === 'gate' && String(raw) === 'auto') { p.gateAuto = true; return true; }
      console.warn(`[tracks] parameter "${key}" needs a number, got "${String(raw)}"`);
      return false;
    }
    target[k] = v;
    if (k === 'gate') p.gateAuto = false;
    return true;
  }
  if (typeof def === 'boolean') {
    target[k] = truthy(raw);
    return true;
  }
  const s = String(raw);
  if (k === 'track' && !TRACKS.includes(s)) { console.warn(`[tracks] track must be solaris|ironvale|frostmaw|kowloon|caldera|synesthesia`); return false; }
  if (k === 'quality' && !QUALITIES.includes(s)) { console.warn(`[tracks] quality must be ultra|high|medium|low`); return false; }
  if (k === 'mode' && !MODES.includes(s)) { console.warn(`[tracks] mode must be arcade|slalom|gauntlet`); return false; }
  target[k] = s;
  return true;
}

export function parseQuery(search: string, into: Params = createParams()): Params {
  const q = new URLSearchParams(search);
  for (const [k, v] of q) setParam(into, k, v);
  return into;
}
