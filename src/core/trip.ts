/**
 * Shared per-frame "trip" data for Synesthesia Rapids and the zone crossfade. Pure; visuals and HUD only:
 * physics, game, AI and CPU water must never import this file.
 */
import { createTripEffects, type TripEffects } from './flashSafety';
import { smoothstep, wrap, wrapDelta } from './math';

export const TRIP_BAND_COUNT = 32;

/** Order of the components of TripFrame.zone and uZone. */
export const ZONE_KEYS = ['melt', 'mobius', 'cathedral', 'ego'] as const;
export type ZoneKey = (typeof ZONE_KEYS)[number];

// WIRING: ZoneDef, PortalDef, TripSpec and LandingZone are the planned core/types.ts additions
// (TrackLayout.trip?: TripSpec, TrackLayout.landingZones?: LandingZone[]). Move or re-export, do not diverge.
export interface ZoneDef {
  s0: number; // main-line distance where the zone begins; it runs to the next zone's s0 (wrapping)
  key: ZoneKey;
  name: string;
}
export interface PortalDef { branch: number; s: number; u: number; h: number; radius: number }
export interface TripSpec {
  zones: ZoneDef[]; // ascending s0
  blendM: number; // crossfade width, centred on each boundary
  portals: PortalDef[];
  speedUnit: 'mph';
}
export interface LandingZone {
  branch: number;
  s0: number;
  s1: number;
  heavyFall: number; // m/s
  toleranceBonusDeg: number;
}

export type ZoneWeights = [number, number, number, number];

/** Everything the trip visuals read in one frame. One instance, written in place by the TripDirector. */
export interface TripFrame {
  bass: number; // 0..1, smoothed
  mids: number;
  highs: number;
  beatImpulse: number; // raw detector spike. Never a brightness input.
  bands: Float32Array; // TRIP_BAND_COUNT values 0..1, low to high
  songBeat: number; // continuous, songBeatAt(render sim time)
  sparkSeed: number; // steps on each detected beat: re-seeds sparkle position and hue at constant energy
  rippleKick: number; // 0..1: ripple phase and slope sharpness, energy compensated
  zone: ZoneWeights; // in ZONE_KEYS order, sums to 1
  intensity: number; // Trip Intensity 0..1
  reduce: boolean; // resolved Reduce Flashing
  boost: number; // 0..1, FlashGovernor.boostLevel (slew limited), never the raw input
  effects: TripEffects;
}

export function createTripFrame(): TripFrame {
  return {
    bass: 0, mids: 0, highs: 0, beatImpulse: 0, bands: new Float32Array(TRIP_BAND_COUNT), songBeat: 0,
    sparkSeed: 0, rippleKick: 0, zone: [1, 0, 0, 0], intensity: 1, reduce: false, boost: 0,
    effects: createTripEffects(),
  };
}

/** Index into `zones` of the zone containing mainS, ignoring the crossfade (for banners). -1 if there are none. */
export function zoneIndexAt(mainS: number, zones: readonly ZoneDef[], lapLength: number): number {
  const n = zones.length;
  for (let i = 0; i < n; i++) {
    const start = zones[i]!.s0;
    const span = n === 1 ? lapLength : wrap(zones[(i + 1) % n]!.s0 - start, lapLength);
    if (wrap(mainS - start, lapLength) < span) return i;
  }
  return n > 0 ? 0 : -1;
}

function zoneSlot(zone: ZoneDef): number {
  return Math.max(0, ZONE_KEYS.indexOf(zone.key));
}

/**
 * Smooth zone weights at mainS, including the crossfade across the lap line. Zones must be longer than blendM.
 * Writes into `out` (ZONE_KEYS order, sums to 1) and returns it; allocates nothing.
 */
export function zoneWeights(
  mainS: number, zones: readonly ZoneDef[], blendM: number, lapLength: number, out: ZoneWeights,
): ZoneWeights {
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  out[3] = 0;
  const n = zones.length;
  if (n === 0) {
    out[0] = 1;
    return out;
  }
  const half = blendM / 2;
  if (n > 1 && half > 0) {
    for (let i = 0; i < n; i++) {
      const d = wrapDelta(mainS, zones[i]!.s0, lapLength);
      if (Math.abs(d) < half) {
        const t = smoothstep(-half, half, d);
        out[zoneSlot(zones[i]!)]! += t;
        out[zoneSlot(zones[(i + n - 1) % n]!)]! += 1 - t;
        return out;
      }
    }
  }
  out[zoneSlot(zones[zoneIndexAt(mainS, zones, lapLength)]!)] = 1;
  return out;
}
