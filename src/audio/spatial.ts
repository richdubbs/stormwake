/**
 * Pure spatial-audio maths (no Web Audio, no allocation): Doppler pitch from relative velocity,
 * nearest-N rival selection with hysteresis, air absorption and combo scales.
 * PannerNode has no Doppler, so we compute the pitch ratio ourselves and feed it to the sources.
 */

export const SPEED_OF_SOUND = 343; // m/s

/**
 * Frequency ratio f_heard / f_emitted for a source at (sx,sy,sz) moving with (svx,svy,svz) and a
 * listener at (lx,ly,lz) moving with (lvx,lvy,lvz). Uses the velocity components along the line
 * joining them: f'/f = (c + v_listener_toward_source) / (c + v_source_away_from_listener).
 * Result is clamped to [minRatio, maxRatio]. Returns 1 when they coincide.
 */
export function dopplerRatio(
  lx: number, ly: number, lz: number, lvx: number, lvy: number, lvz: number,
  sx: number, sy: number, sz: number, svx: number, svy: number, svz: number,
  c = SPEED_OF_SOUND, minRatio = 0.55, maxRatio = 1.9,
): number {
  const dx = sx - lx, dy = sy - ly, dz = sz - lz;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1e-3) return 1;
  const inv = 1 / d;
  const ux = dx * inv, uy = dy * inv, uz = dz * inv;
  const limit = 0.85 * c;
  let vl = lvx * ux + lvy * uy + lvz * uz; // + = listener moving toward the source
  let vs = svx * ux + svy * uy + svz * uz; // + = source moving away from the listener
  vl = vl > limit ? limit : vl < -limit ? -limit : vl;
  vs = vs > limit ? limit : vs < -limit ? -limit : vs;
  const r = (c + vl) / (c + vs);
  if (!(r === r)) return 1; // NaN guard (non-finite positions/velocities)
  return r < minRatio ? minRatio : r > maxRatio ? maxRatio : r;
}

/**
 * Choose the `maxVoices` nearest of `n` candidates. `ids[i]`/`d2[i]` describe candidate i;
 * `current[v]` is the id presently held by voice v (-1 = free). Incumbents get their distance
 * discounted by `hysteresis` (0.85 = a challenger must be ~15% closer) so the 6th/7th boat do
 * not flap. Writes 1 into `chosen[i]` for selected candidates (0 otherwise). Returns the count.
 */
export function selectNearest(
  ids: Int32Array, d2: Float32Array, n: number, current: Int32Array, maxVoices: number,
  hysteresis: number, chosen: Uint8Array, scratch: Float32Array,
): number {
  const h2 = hysteresis * hysteresis;
  for (let i = 0; i < n; i++) {
    chosen[i] = 0;
    let inc = false;
    for (let v = 0; v < maxVoices; v++) if (current[v] === ids[i]) { inc = true; break; }
    scratch[i] = inc ? d2[i]! * h2 : d2[i]!;
  }
  let count = 0;
  const take = Math.min(maxVoices, n);
  while (count < take) {
    let best = -1, bestS = Infinity;
    for (let i = 0; i < n; i++) if (!chosen[i] && scratch[i]! < bestS) { bestS = scratch[i]!; best = i; }
    if (best < 0) break;
    chosen[best] = 1;
    count++;
  }
  return count;
}

/** Air absorption: low-pass cutoff (Hz) for a source `d` metres away. */
export function airAbsorptionHz(d: number): number {
  const hz = 20000 / (1 + d / 70);
  return hz < 1800 ? 1800 : hz;
}

/** Ring-combo scale: major pentatonic degrees, climbing by an octave every 5 rings, capped at +19 semitones. */
const PENT = [0, 2, 4, 7, 9];
export function ringSemitones(combo: number): number {
  const c = Math.max(0, Math.floor(combo) - 1);
  const s = PENT[c % 5]! + 12 * Math.floor(c / 5);
  return s > 19 ? 19 : s;
}

/** Distance-based speed-of-sound delay (s), capped. */
export function soundDelay(distance: number, cap = 1.4): number {
  const d = distance / SPEED_OF_SOUND;
  return d > cap ? cap : d;
}
