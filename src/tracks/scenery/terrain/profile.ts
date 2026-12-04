/**
 * Wall cross-section generator. Every profile has the SAME node layout so any two specs can be blended
 * node by node and ribbon topology never changes along a branch:
 *
 *   node 0      floor junction        (d = 0, h = -fe)       fe = depth under the water at the channel edge
 *   node 1      under water           (d = 0, h = -0.45 fe)
 *   node 2      waterline             (d = 0, h = 0)          hard walls start EXACTLY at the channel edge
 *   node 3..4   wet band / foot       (h ~ 1.6, ~3.4)
 *   node 5..    Ns strata x 3 nodes   (face middle, face top, ledge tread)
 *   last 6      outer land            (shoulder, plateau, falloff, skirt)
 *
 * d = metres outward from the channel edge (before curvature compression), h = metres above the water
 * level at that edge. All noise is evaluated at world positions, so rows and segments agree exactly.
 */
import { clamp, smoothstep } from '../../../core/math';
import { fbm3, ridged3, vnoise3 } from '../kit/noise';
import type { WallSpec } from './styleTypes';

export const OUTER_NODES = 6;
export const WET_NODES = 5;

export const nodeCount = (Ns: number): number => WET_NODES + 3 * Ns + OUTER_NODES;
/** Column index of the first node that belongs to the far land (outer part). */
export const outerStart = (Ns: number): number => WET_NODES + 3 * Ns;
/** Column index of the crest (last ledge tread). */
export const crestNode = (Ns: number): number => WET_NODES + 3 * Ns - 1;

export interface ProfileEnv {
  Ns: number;
  /** Depth of the seabed under the water at the channel edge (m, positive). */
  fe: number;
  /** World position of the channel edge on this side, and the outward horizontal unit vector. */
  ex: number; ez: number; ox: number; oz: number;
  /** Water elevation at the edge and at the centre line. */
  yEdge: number;
  cy: number;
  /** Along-track noise coordinate (distance s plus a per-branch offset). */
  s: number;
  sea: number;
  /** Absolute land level of the style at world (x, z): the far end of every wall settles onto it. */
  land: (x: number, z: number) => number;
  /**
   * The style meshes its land function as a heightfield (far field). Walls then end on that surface exactly and
   * continue as an apron 4 m BELOW it (hidden under the fill) instead of diving away.
   */
  fill: boolean;
}

/** Large + crag noise in roughly [-1.2, 1.2], zero mean. */
export function rockNoise(x: number, y: number, z: number): number {
  return (fbm3(x * 0.026, y * 0.045, z * 0.026, 4) - 0.5) * 2 + (ridged3(x * 0.055, y * 0.13, z * 0.055, 2) - 0.35) * 0.55;
}

/** Rolling-hill noise in [-1, 1]. */
export function hillNoise(x: number, z: number): number {
  return (fbm3(x * 0.0052 + 11.3, 4.2, z * 0.0052 - 7.9, 3) - 0.5) * 2;
}

const _nz = (k: number, s: number, salt: number): number => vnoise3(k * 3.17 + salt, s * 0.011, salt * 0.37 + 5.5);

export function fillProfile(spec: WallSpec, env: ProfileEnv, d: ArrayLike<number> & { [i: number]: number }, h: ArrayLike<number> & { [i: number]: number }): void {
  const Ns = env.Ns;
  const K = nodeCount(Ns);
  const fe = env.fe;
  d[0] = 0; h[0] = -fe;
  if (spec.type === 'rise') fillRise(spec, env, d, h);
  else if (spec.type === 'drop') fillDrop(spec, env, d, h);
  else if (spec.type === 'ramp') fillRamp(spec, env, d, h);
  else fillShelf(spec, env, d, h);
  // Guard against NaN and negative d.
  for (let i = 0; i < K; i++) {
    if (!(d[i]! >= 0)) d[i] = 0;
    if (!Number.isFinite(h[i]!)) h[i] = 0;
  }
  d[0] = 0;
}

function outer(
  spec: WallSpec, env: ProfileEnv, dc: number, hc: number, d: { [i: number]: number }, h: { [i: number]: number },
  useLand: boolean,
): void {
  const o = outerStart(env.Ns);
  const pw = spec.plateau;
  const fl = spec.fall;
  const fd = spec.fallDrop;
  const hill = spec.hill;
  const px = (dd: number): number => env.ex + env.ox * (dc + dd);
  const pz = (dd: number): number => env.ez + env.oz * (dc + dd);
  const nzAt = (dd: number): number => hillNoise(px(dd), pz(dd));
  const base = pw + 4;
  const landRel = (dd: number): number => (useLand ? env.land(px(dd), pz(dd)) - env.yEdge : hc - fd);
  d[o] = dc + 0.15 * pw + 1; h[o] = hc + 0.5 + hill * 0.2 * nzAt(0.15 * pw + 1);
  d[o + 1] = dc + 0.55 * pw + 2; h[o + 1] = hc + 0.9 + hill * 0.7 * nzAt(0.55 * pw + 2);
  d[o + 2] = dc + base; h[o + 2] = hc + hill * nzAt(base);
  const l4 = landRel(base + fl);
  d[o + 4] = dc + base + fl; h[o + 4] = l4 + (env.fill && useLand ? 0 : hill * 0.6 * nzAt(base + fl));
  d[o + 3] = dc + base + 0.4 * fl; h[o + 3] = hc + (l4 - hc) * 0.55 + hill * nzAt(base + 0.4 * fl);
  if (spec.shortSkirt) {
    // the ribbon ends in a face of rock that drops far under any ground: no edge of it is ever seen with sky beneath
    d[o + 5] = dc + base + fl + 3; h[o + 5] = Math.min(h[o + 4]!, hc) - 72;
  } else if (env.fill && useLand) {
    d[o + 5] = dc + base + fl + 90; h[o + 5] = landRel(base + fl + 90) - 4;
  } else {
    d[o + 5] = dc + base + fl + 36; h[o + 5] = Math.min(h[o + 4]!, landRel(base + fl + 36)) - 90;
  }
}

function fillRise(spec: WallSpec, env: ProfileEnv, d: { [i: number]: number }, h: { [i: number]: number }): void {
  const Ns = env.Ns;
  d[1] = 0; h[1] = -0.45 * env.fe;
  d[2] = 0; h[2] = 0;
  const Hc = Math.max(1.5, env.cy + spec.H - env.yEdge); // crest above the edge water
  const hb = Math.min(3.4, 0.6 * Hc);
  d[3] = spec.lean * 0.5 * hb * 0.5; h[3] = hb * 0.47;
  d[4] = spec.lean * hb * 0.6; h[4] = hb;
  // stratum thickness weights
  const w: number[] = [];
  let wsum = 0;
  for (let k = 0; k < Ns; k++) {
    const v = 1 + spec.uneven * (_nz(k, env.s, 1.3) * 2 - 1) * 0.8;
    w.push(Math.max(0.25, v));
    wsum += w[k]!;
  }
  let dd = d[4]!;
  let hh = h[4]!;
  const Hs = Math.max(0.2, Hc - hh);
  let rawTop = hh;
  const tmpH: number[] = [];
  const tmpD: number[] = [];
  for (let k = 0; k < Ns; k++) {
    const dz = (Hs * w[k]!) / wsum;
    const lean = spec.lean + (_nz(k, env.s, 4.1) - 0.5) * 0.34;
    const bulge = (_nz(k, env.s * 1.7, 8.3) - 0.5) * 0.18 * dz;
    const run = spec.ledge * (0.35 + 1.3 * _nz(k, env.s, 2.9));
    const dMid = Math.max(dd * 0.9, dd + lean * 0.5 * dz + bulge);
    const dTop = Math.max(0, dd + lean * dz + bulge * 0.4);
    const hMid = hh + 0.55 * dz;
    const hTop = hh + dz;
    const climb = (spec.tread ?? 0.12) * run;
    tmpD.push(dMid, dTop, dTop + run); tmpH.push(hMid, hTop, hTop + climb);
    dd = dTop + run;
    hh = hTop + climb;
    rawTop = hh;
  }
  const scale = (Hc - h[4]!) / Math.max(0.1, rawTop - h[4]!);
  for (let i = 0; i < tmpD.length; i++) {
    d[WET_NODES + i] = tmpD[i]!;
    h[WET_NODES + i] = h[4]! + (tmpH[i]! - h[4]!) * scale;
  }
  const crest = crestNode(Ns);
  if (spec.faults) breakLedges(spec.faults, env, d, h, crest);
  outer(spec, env, d[crest]!, h[crest]!, d, h, true);
  // rock noise on everything above the foot; strongest on faces, damped near the top ledge
  const K = nodeCount(Ns);
  for (let i = 3; i < K; i++) {
    const x = env.ex + env.ox * d[i]!;
    const z = env.ez + env.oz * d[i]!;
    const y = env.yEdge + h[i]!;
    const up = smoothstep(0, 10, h[i]!);
    const n = rockNoise(x, y, z);
    const isFace = i < outerStart(Ns);
    const amp = spec.rough * (isFace ? 0.35 + 0.65 * up : 0.35);
    d[i] = Math.max(i <= 4 ? 0 : 0, d[i]! + n * amp);
    if (isFace && i >= WET_NODES) h[i] = h[i]! + n * amp * 0.18;
  }
  // keep node heights monotone on the face so triangles never fold
  for (let i = WET_NODES; i < outerStart(Ns); i++) h[i] = Math.max(h[i]!, h[i - 1]! + 0.05);
  // the very top of the crest must stay at the crest height exactly
}

/** A fixed value in 0..1 for lattice point (i, k). */
const lattice = (i: number, k: number, salt: number): number => {
  const v = Math.sin(i * 127.1 + k * 311.7 + salt * 74.7) * 43758.5453;
  return v - Math.floor(v);
};

/** WallSpec.faults: shift each stratum block by block along the cliff (pure function of the along-track coordinate). */
function breakLedges(faults: number, env: ProfileEnv, d: { [i: number]: number }, h: { [i: number]: number }, crest: number): void {
  for (let k = 0; k < env.Ns; k++) {
    const at = env.s / 23 + k * 0.37 + lattice(Math.floor(env.s / 61), k, 3) * 0.35;
    const i = Math.floor(at);
    // a block holds level for most of its length and steps to the next over the last of it
    const t = smoothstep(0.7, 1, at - i);
    const block = (salt: number): number => lattice(i, k, salt) + (lattice(i + 1, k, salt) - lattice(i, k, salt)) * t - 0.5;
    const lift = block(1) * faults * (k === env.Ns - 1 ? 0.35 : 1);
    const proud = block(2) * faults * 1.15;
    for (let j = 0; j < 3; j++) {
      const n = WET_NODES + 3 * k + j;
      if (n >= crest) continue;
      h[n] = clamp(h[n]! + lift, h[4]! + 0.1, h[crest]! - (crest - n) * 0.12);
      d[n] = Math.max(d[4]!, d[n]! + proud);
    }
  }
}

function fillDrop(spec: WallSpec, env: ProfileEnv, d: { [i: number]: number }, h: { [i: number]: number }): void {
  const Ns = env.Ns;
  const G = Math.max(1, env.yEdge - spec.groundY);
  d[1] = 0; h[1] = -0.45 * env.fe;
  d[2] = 0; h[2] = 0;
  d[3] = 0; h[3] = 0.35;
  d[4] = 0; h[4] = 0.62;
  d[5] = 1.2; h[5] = 0.62;
  d[6] = 2.6; h[6] = 0.62;
  d[7] = 2.9; h[7] = 0.2;
  const faceNodes = 3 * Ns - 3;
  let db = 2.9;
  for (let i = 0; i < faceNodes; i++) {
    const t = (i + 1) / faceNodes;
    const course = (_nz(i, env.s * 0.5, 3.3) - 0.5) * 0.35;
    const x = env.ex + env.ox * 3;
    const z = env.ez + env.oz * 3;
    const k = rockNoise(x, env.yEdge - G * t, z) * spec.rough * 0.05;
    d[8 + i] = 2.9 + spec.batter * G * t + course * (1 - t) + k;
    h[8 + i] = 0.2 - t * (G + 0.2);
    db = d[8 + i]!;
  }
  const o = outerStart(Ns);
  const gy = -G;
  d[o] = db + 3; h[o] = gy + 0.2;
  d[o + 1] = db + 14; h[o + 1] = gy - 0.5 + hillNoise(env.ex + env.ox * 14, env.ez + env.oz * 14) * 0.6;
  d[o + 2] = db + 38; h[o + 2] = gy - 2.2;
  d[o + 3] = db + 95; h[o + 3] = gy - 7;
  d[o + 4] = db + 200; h[o + 4] = gy - 18;
  d[o + 5] = db + 280; h[o + 5] = gy - 70;
}

/**
 * Submerged sill from this channel into another one beside it: the bed eases (smoothstep) from this edge's depth `fe` to
 * `rampTo` over the gap `reach`, then falls away steeply so it stays UNDER the other channel's floor (never a bench inside
 * it). Nothing of it is above the water, so channel overlaps cannot leave stray terrain in either channel.
 */
function fillRamp(spec: WallSpec, env: ProfileEnv, d: { [i: number]: number }, h: { [i: number]: number }): void {
  const Ns = env.Ns;
  const fe = env.fe;
  const to = Math.max(0.3, spec.rampTo);
  const gap = Math.max(1.5, spec.reach);
  const Ni = WET_NODES + 3 * Ns;
  const bed = (dd: number): number => (dd <= gap ? -fe + (fe - to) * smoothstep(0, 1, dd / gap) : -to - 0.7 * (dd - gap));
  d[1] = Math.min(0.6, gap * 0.1); h[1] = -fe;
  d[2] = Math.min(1.4, gap * 0.2); h[2] = bed(d[2]!);
  const n = Ni - 3;
  const nGap = Math.max(2, Math.round(n * 0.6));
  for (let i = 3; i < Ni; i++) {
    const k = i - 3;
    const dd = k < nGap ? d[2]! + (gap - d[2]!) * ((k + 1) / nGap) : gap + 70 * Math.pow((k - nGap + 1) / Math.max(1, n - nGap), 1.4);
    d[i] = Math.max(d[i - 1]! + 0.02, dd);
    h[i] = bed(d[i]!);
  }
  const dc = d[Ni - 1]!;
  const hc = h[Ni - 1]!;
  const o = outerStart(Ns);
  d[o] = dc + 4; h[o] = hc - 3;
  d[o + 1] = dc + 14; h[o + 1] = hc - 10;
  d[o + 2] = dc + 40; h[o + 2] = hc - 28;
  d[o + 3] = dc + 90; h[o + 3] = hc - 60;
  d[o + 4] = dc + 200; h[o + 4] = hc - 130;
  d[o + 5] = dc + 280; h[o + 5] = hc - 200;
}

function fillShelf(spec: WallSpec, env: ProfileEnv, d: { [i: number]: number }, h: { [i: number]: number }): void {
  const Ns = env.Ns;
  const fe = env.fe;
  const Hrel = env.cy + spec.H - env.yEdge;
  const land = Hrel > 0.3;
  const beachW = spec.reach > 0 ? spec.reach : clamp(fe / 0.085 + Hrel * 2.2, 10, 70);
  const W = land ? beachW : 230;
  const steps = land && spec.ledge > 0.5 ? Math.max(2, Math.round(Hrel / 9)) : 0;
  const hTarget = land ? Hrel : Math.min(Hrel, -fe - 4);
  const inner = Math.max(30, W * 1.15);
  const Ni = WET_NODES + 3 * Ns;
  d[1] = 0.6; h[1] = -fe;
  d[2] = 1.4; h[2] = -fe;
  for (let i = 3; i < Ni; i++) {
    const f = i / (Ni - 1);
    const dd = inner * Math.pow(f, 1.7);
    d[i] = dd;
    const x = env.ex + env.ox * dd;
    const z = env.ez + env.oz * dd;
    // `flat`: the bed stays level for that many metres, then shoals over the rest of the beach (same end point)
    let S = spec.flat > 0 ? smoothstep(0, 1, (dd - spec.flat) / Math.max(1, W - spec.flat)) : smoothstep(0, 1, dd / W);
    if (steps > 0 && S > 0.02 && S < 0.98) {
      // terraces: quantise the rise into treads and short risers (villa terraces, rip-rap benches)
      const t = S * steps;
      const f = t - Math.floor(t);
      S = (Math.floor(t) + smoothstep(0.5, 0.85, f)) / steps;
    }
    let hh = -fe + (hTarget + fe) * S;
    const ripple = vnoise3(x * 0.07, 3.1, z * 0.07) - 0.5;
    hh += ripple * 0.5 * Math.min(1, dd / 12) + (land ? hillNoise(x, z) * spec.hill * 0.35 * S : hillNoise(x, z) * 1.5 * S);
    h[i] = hh;
  }
  const dc = d[Ni - 1]!;
  const hc = h[Ni - 1]!;
  outer(spec, env, dc, hc, d, h, land);
  // seabed sinks away: make sure open-sea shelves never rise above the water by noise
  if (!land) {
    const K = nodeCount(Ns);
    for (let i = 3; i < K; i++) h[i] = Math.min(h[i]!, -fe * 0.9 - 0.4 * (i / K));
  }
}

/**
 * Inner-side curvature compression: maps a metric distance d to d' so adjacent rows never cross on the inside
 * of a bend. `c` = reach (m); pass Infinity for the outer side / straights.
 */
export function compress(dist: number, c: number): number {
  if (!(c < 1e4)) return dist;
  return c * Math.tanh(dist / c);
}
