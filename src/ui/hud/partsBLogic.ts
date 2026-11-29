/**
 * Pure (DOM-free, allocation-aware) logic behind the "B" HUD parts: Minimap, SpeedGauge, EdgeFx and
 * ModePanel. Everything here is unit-tested in tests/uiHudB.test.ts; the parts only wire it to the DOM.
 */
import { MAX_FUEL } from '../../core/types';

/** Finite number or `fallback` (NaN / +-Infinity never reach the DOM or a canvas call). */
export const fin = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);

/** Number clamped into [lo, hi]: NaN becomes `fallback`, +-Infinity saturate at the bounds. */
export function sane(v: number, lo: number, hi: number, fallback: number): number {
  const x = Number.isNaN(v) ? fallback : v;
  return x < lo ? lo : x > hi ? hi : x;
}

/** NaN-safe clamps: a NaN from the sim collapses to the lower bound instead of leaking into attributes. */
export const clamp = (v: number, lo: number, hi: number): number => (v > lo ? (v < hi ? v : hi) : lo);
export const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

// ───────────────────────────── minimap: course -> plate ─────────────────────────────

export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }
/** px = x * scale + tx ; py = z * scale + ty (world -Z is "north", so it ends up UP on screen). */
export interface PlateFit { scale: number; tx: number; ty: number }

export function newBounds(): Bounds {
  return { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
}

export function growBounds(b: Bounds, x: number, z: number): void {
  if (x < b.minX) b.minX = x;
  if (x > b.maxX) b.maxX = x;
  if (z < b.minZ) b.minZ = z;
  if (z > b.maxZ) b.maxZ = z;
}

/** Uniform, centred, north-up fit of the whole course into a w x h plate with `pad` px of padding. */
export function fitBounds(b: Bounds, w: number, h: number, pad: number): PlateFit {
  if (!(b.maxX >= b.minX) || !(b.maxZ >= b.minZ)) return { scale: 1, tx: w / 2, ty: h / 2 };
  const spanX = Math.max(1, b.maxX - b.minX); // a 1 m minimum keeps a one-point "course" finite
  const spanZ = Math.max(1, b.maxZ - b.minZ);
  const minX = (b.minX + b.maxX) / 2 - spanX / 2;
  const minZ = (b.minZ + b.maxZ) / 2 - spanZ / 2;
  const scale = Math.max(1e-6, Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanZ));
  return {
    scale,
    tx: (w - spanX * scale) / 2 - minX * scale,
    ty: (h - spanZ * scale) / 2 - minZ * scale,
  };
}

export const plateX = (f: PlateFit, x: number): number => x * f.scale + f.tx;
export const plateY = (f: PlateFit, z: number): number => z * f.scale + f.ty;

/**
 * Canvas rotation (radians, clockwise on screen) for a chevron that points UP at yaw 0.
 * Boat yaw 0 faces -Z (screen up) and positive yaw turns LEFT, so the canvas angle is -yaw.
 */
export const chevronAngle = (yaw: number): number => 0 - yaw;

/** How many samples to skip so consecutive polyline points are at least `minPx` apart. */
export function sampleStride(count: number, lengthWorld: number, scale: number, minPx: number): number {
  if (count < 2) return 1;
  const spacingPx = (lengthWorld / count) * scale;
  return Math.max(1, Math.floor(minPx / Math.max(1e-6, spacingPx)));
}

/**
 * Redraw gating for the minimap's dynamic layer. Slots hold plate-space positions; `set` flags the gate dirty
 * only when a dot toggled, changed colour index or moved more than `threshold` px since the last commit.
 * Typed arrays only, so the per-frame path allocates nothing.
 */
export class DotGate {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly on: Uint8Array;
  private readonly lx: Float32Array;
  private readonly ly: Float32Array;
  private readonly lon: Uint8Array;
  private readonly thr2: number;
  dirty = true;
  angle = 0;
  private lastAngle = 1e9;
  private readonly angleThr: number;

  constructor(readonly count: number, thresholdPx = 0.6, angleThresholdRad = 0.05) {
    this.x = new Float32Array(count);
    this.y = new Float32Array(count);
    this.on = new Uint8Array(count);
    this.lx = new Float32Array(count);
    this.ly = new Float32Array(count);
    this.lon = new Uint8Array(count);
    this.thr2 = thresholdPx * thresholdPx;
    this.angleThr = angleThresholdRad;
  }

  set(i: number, px: number, py: number, active: boolean): void {
    const a = active ? 1 : 0;
    this.x[i] = px;
    this.y[i] = py;
    this.on[i] = a;
    if (this.dirty) return;
    if (a !== this.lon[i]!) { this.dirty = true; return; }
    if (a === 0) return;
    const dx = px - this.lx[i]!;
    const dy = py - this.ly[i]!;
    if (dx * dx + dy * dy > this.thr2) this.dirty = true;
  }

  setAngle(a: number): void {
    this.angle = a;
    if (!this.dirty && Math.abs(a - this.lastAngle) > this.angleThr) this.dirty = true;
  }

  /** Force the next `dirty` read to be true (colour change, ring counter, resize, new race...). */
  invalidate(): void { this.dirty = true; }

  /** Call right after redrawing: remembers what was drawn. */
  commit(): void {
    this.lx.set(this.x);
    this.ly.set(this.y);
    this.lon.set(this.on);
    this.lastAngle = this.angle;
    this.dirty = false;
  }
}

// ───────────────────────────── speed gauge ─────────────────────────────

/** The dial opens at the bottom: it starts at 150 deg (lower left), sweeps 240 deg clockwise over the top. */
export const DIAL_START_DEG = 150;
export const DIAL_SWEEP_DEG = 240;
/** Dial full scale is the boat's Overdrive ceiling plus 5% headroom so Overspeed never pins the needle. */
export const DIAL_HEADROOM = 1.05;

/** Hard bounds for any speed on the dial; also keeps the tick loop bounded whatever the model says. */
export const MAX_DIAL_KT = 1000;
export const dialMaxKt = (overdriveKt: number): number => sane(overdriveKt * DIAL_HEADROOM, 1, MAX_DIAL_KT, 200 * DIAL_HEADROOM);
export const speedFrac = (speedKt: number, overdriveKt: number): number => clamp01(speedKt / dialMaxKt(overdriveKt));
/** Where the natural top speed sits on the dial (kept strictly inside the arc so zones never collapse). */
export const baseFrac = (baseKt: number, overdriveKt: number): number => clamp(fin(baseKt, 0) / dialMaxKt(overdriveKt), 0.05, 0.97);
export const dialAngle = (frac: number): number => DIAL_START_DEG + clamp01(frac) * DIAL_SWEEP_DEG;

/** Fill lengths for the two dial zones (0..1 each): [0, base] cool zone and [base, 1] overspeed zone. */
export function zoneFills(speedKt: number, baseKt: number, overdriveKt: number): { cool: number; hot: number } {
  const v = speedFrac(speedKt, overdriveKt);
  const b = baseFrac(baseKt, overdriveKt);
  return { cool: clamp01(v / b), hot: clamp01((v - b) / (1 - b)) };
}

export function polar(cx: number, cy: number, r: number, deg: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

const f2 = (n: number): string => (Math.round(n * 100) / 100).toString();

/** SVG arc path along a circle between two angles (degrees, increasing clockwise on screen). */
export function arcPath(cx: number, cy: number, r: number, deg0: number, deg1: number): string {
  const p0 = polar(cx, cy, r, deg0);
  const p1 = polar(cx, cy, r, deg1);
  const large = Math.abs(deg1 - deg0) > 180 ? 1 : 0;
  const sweep = deg1 >= deg0 ? 1 : 0;
  return `M${f2(p0.x)} ${f2(p0.y)}A${f2(r)} ${f2(r)} 0 ${large} ${sweep} ${f2(p1.x)} ${f2(p1.y)}`;
}

/** Speed shown on the readout: integer knots, never negative, capped to three digits. */
export const displayKt = (speedKt: number): number => clamp(Math.round(speedKt), 0, 999);

/** "88" -> lead "0" (dimmed ghost zero) + val "88"; 0 -> lead "00" + val "0". Always three characters in total. */
export function splitSpeed(kt: number): { lead: string; val: string } {
  const val = String(displayKt(kt));
  return { lead: '00'.slice(0, 3 - val.length), val };
}

/** Tick description for the scale: every 10 kt, a major every 50 kt. */
export interface Tick { deg: number; major: boolean; kt: number }
export function buildTicks(overdriveKt: number, stepKt = 10, majorEvery = 5): Tick[] {
  const max = dialMaxKt(overdriveKt);
  const step = stepKt > 0 ? stepKt : 10;
  const count = Math.min(MAX_DIAL_KT / step, Math.floor(max / step + 1e-6)); // bounded even for absurd input
  const out: Tick[] = [];
  for (let i = 0; i <= count; i++) {
    const kt = i * step;
    out.push({ deg: dialAngle(kt / max), major: i % majorEvery === 0, kt });
  }
  return out;
}

// boost bar -----------------------------------------------------------------------------

export const BOOST_SEGMENTS = 12; // one segment per second of tank (MAX_FUEL)
export const READY_FUEL = 0.2; // Overdrive can be lit above this
/** Spec 2.4: a Surge Vault costs 0.8 s but needs only 0.5 s in the tank (below that it is the tiny emergency hop). */
export const VAULT_FUEL = 0.5;
/** Segment fill resolution: 1/20 s steps. */
export const FUEL_STEPS = 20;

/** Fill (0..FUEL_STEPS) of segment i for the given fuel. */
export function segmentFill(fuel: number, i: number): number {
  return Math.round(clamp01(fuel - i) * FUEL_STEPS);
}

/** Quantised fuel (0.05 s steps) as an integer, for change detection. */
export const fuelStep = (fuel: number): number => Math.round(clamp(fuel, 0, MAX_FUEL) * FUEL_STEPS);

/** 0 cool blue, 1 amber, 2 hot crimson-orange (near full, or while Overdrive burns). */
export function fuelTone(fuel: number, overdrive: boolean): 0 | 1 | 2 {
  if (overdrive || fuel >= 10.5) return 2;
  if (fuel >= 8) return 1;
  return 0;
}

/** 0 not usable, 1 Overdrive ready (fuel > 0.2), 2 Overdrive and a Surge Vault both allowed (fuel >= 0.5). */
export function boostReadiness(fuel: number): 0 | 1 | 2 {
  if (fuel >= VAULT_FUEL) return 2;
  if (fuel > READY_FUEL) return 1;
  return 0;
}

export const fmtFuel = (fuel: number): string => `${clamp(fuel, 0, MAX_FUEL).toFixed(1)}s`;

// ───────────────────────────── hazards on the minimap ─────────────────────────────

/** Should hazard `index` be drawn? Always-on hazards in every mode, all of them in the Gauntlet, never once detonated. */
export function hazardShown(always: boolean | undefined, mode: string, dead: Uint8Array | null, index: number): boolean {
  if (dead && dead[index] === 1) return false;
  return always === true || mode === 'gauntlet';
}

// ───────────────────────────── mode panel ─────────────────────────────

export const PACE_GOLD = 0;
export const PACE_SILVER = 1;
export const PACE_BRONZE = 2;
export const PACE_OVER = 3;
export type Pace = 0 | 1 | 2 | 3;

/**
 * Best medal the run is still on pace for given the elapsed score time (race time + penalties). A par of 0
 * (or less) means "no par defined": it is treated as already lost. Returns PACE_OVER when nothing is left.
 */
export function medalPace(elapsed: number, gold: number, silver: number, bronze: number): Pace {
  if (gold > 0 && elapsed <= gold) return PACE_GOLD;
  if (silver > 0 && elapsed <= silver) return PACE_SILVER;
  if (bronze > 0 && elapsed <= bronze) return PACE_BRONZE;
  return PACE_OVER;
}

/** Combo glow tier 0..4 (dim, cyan, gold, amber, crimson-hot). */
export function comboHeat(combo: number): 0 | 1 | 2 | 3 | 4 {
  if (combo >= 10) return 4;
  if (combo >= 6) return 3;
  if (combo >= 4) return 2;
  if (combo >= 2) return 1;
  return 0;
}

/** Index range [from, to) of progress segments whose lit state flips when the counter moves prev -> next. */
export function segmentDelta(prev: number, next: number, total: number): { from: number; to: number; lit: boolean } {
  const a = clamp(Math.round(prev), 0, total);
  const b = clamp(Math.round(next), 0, total);
  return b >= a ? { from: a, to: b, lit: true } : { from: b, to: a, lit: false };
}

// ───────────────────────────── edge fx ─────────────────────────────

/** Slipstream intensity levels (1/20): each change is one opacity write on the effect container. */
export const SLIP_STEPS = 20;
/** Slipstream intensity quantised to 1/SLIP_STEPS (0 = off). NaN-safe. */
export const slipStep = (v: number): number => Math.round(clamp01(v) * SLIP_STEPS);

/** Wall scrape flashes are throttled so a long scrape does not strobe: minimum seconds between flashes. */
export const WALL_FLASH_GAP = 0.18;

/** Deterministic pseudo-random sequence (mulberry32) for cosmetic layouts: same streaks every run. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ───────────────────────────── debug counters ─────────────────────────────

/** Cheap counters (plain integers) the verification scripts read to prove unchanged frames do no work. */
export const hudBStats = { minimapStatic: 0, minimapRings: 0, minimapDynamic: 0 };
