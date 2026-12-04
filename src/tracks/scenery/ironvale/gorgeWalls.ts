/**
 * Retaining walls and gorge dressing (spec sector 3): counterfort buttresses with cornices, drainage outfalls (pipe
 * mouths, box culverts, weir spills) with streaming water ribbons (fx.waterfall strands merged into ONE draw call, foam
 * splash rings, mist, audio sources), seepage staining, small weep drains, rusted ladders, inspection platforms with
 * lamps, cable trays, pipe racks, access stairs and a rusted lattice footbridge >= 25 m above the water.
 *
 * Everything is placed against the REAL terrain mesh: `Canyon.wallFrame(s, side, y)` probes ctx.ground and returns a frame
 * whose local +Z points into the canyon, +Y follows the leaning face and +X runs along the wall, so a prop's back is
 * embedded in the rock and its front stands proud. Nothing enters the water channel (props protrude at most ~4 m from a
 * wall that already starts at the channel edge; platforms and the footbridge are >= 4 m above the surface).
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { KitSink, LFrame } from '../dynamic/propGeo';
import { BRIDGE } from './gorgeBridgeSpec';
import {
  type Canyon, GORGE_S0, GORGE_S1, member, mergeWithMatrices, newWallSample, type WallSample, lerp, zoneX, ZONE_Z,
} from './gorgeCommon';
import { buildRingGeometry, buildStreamGeometry, createFoamRingMaterial, createStreamMaterial, newUniform, type StreamSeed } from './gorgeFx';

type Side = -1 | 1;
type Rnd = () => number;


export interface PlacedProp {
  kind: 'rib' | 'outfall' | 'drain' | 'platform' | 'ladder' | 'tray' | 'rack' | 'stair';
  s: number;
  side: Side;
  /** Height above the local edge water (m), world position on the wall, |u| of the wall and the channel half width. */
  h: number;
  x: number; y: number; z: number;
  wallU: number; halfWidth: number;
  /** Largest distance (m) the prop reaches out of the wall toward the channel centre. */
  reach: number;
}

export interface WallHandles {
  /** Footbridge geometry facts for tests: deck height above the water and span. */
  footbridge: { s: number; deckAbove: number; span: number } | null;
  outfalls: number;
  drains: number;
  platforms: number;
  ribs: number;
  /** Every wall-mounted prop with its wall position (tests check they stay out of the water). */
  placed: PlacedProp[];
}

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();

/** Everything the feature builders share. */
class WallBuilder {
  readonly F = new LFrame();
  readonly smp: WallSample = newWallSample();
  readonly sink: KitSink;
  readonly streams: StreamSeed[] = [];
  readonly rings: THREE.Matrix4[] = [];
  readonly placed: PlacedProp[] = [];
  private readonly tmpA = {} as ReturnType<BuildContext['frame']>;
  private readonly tmpB = {} as ReturnType<BuildContext['frame']>;

  constructor(readonly ctx: BuildContext, readonly canyon: Canyon) {
    this.sink = new KitSink(ctx.kit, 0, 0);
  }

  /** Water level at the channel edge of `side` at distance s. */
  edgeWater(s: number, side: Side): number {
    const c = this.ctx.frame(0, s, 0, 0, this.tmpA);
    return this.ctx.frame(0, s, side * c.halfWidth, 0, this.tmpB).y;
  }

  /** Place the shared frame on the wall `h` metres above the local edge water. */
  place(s: number, side: Side, h: number): boolean {
    const y = this.edgeWater(s, side) + h;
    const r = this.canyon.wallFrame(s, side, y, this.F, this.smp);
    if (!r) return false;
    this.sink.x = zoneX(r.x);
    this.sink.z = ZONE_Z;
    return true;
  }

  /** Record a placed prop (wall point of the current frame). */
  record(kind: PlacedProp['kind'], s: number, side: Side, h: number, reach: number): void {
    const m = this.smp;
    this.placed.push({ kind, s, side, h, x: m.x, y: m.y, z: m.z, wallU: m.u, halfWidth: m.hw, reach });
  }

  /** Pitch that levels a horizontal element extending along local +Z (the face leans back). */
  get level(): number { return Math.atan(this.smp.lean); }

  get conc(): GeoBuilder { return this.sink.surface('concrete'); }
  get darkc(): GeoBuilder { return this.sink.surface('darkConcrete'); }
  get rust(): GeoBuilder { return this.sink.surface('rustSteel'); }
  get paint(): GeoBuilder { return this.sink.surface('paintedSteel'); }
  get carbon(): GeoBuilder { return this.sink.surface('darkConcrete'); }
  get hazard(): GeoBuilder { return this.sink.surface('hazard'); }

  /** A flat patch lying on the wall plane (facing local +Z), `off` metres proud: stains, joints, efflorescence. */
  decal(g: GeoBuilder, x: number, y: number, w: number, h: number, off = 0.05): void {
    const pts = new Float32Array([
      x - w / 2, y - h / 2, off, x + w / 2, y - h / 2, off,
      x - w / 2, y + h / 2, off, x + w / 2, y + h / 2, off,
    ]);
    g.grid(2, 2, pts, {}, this.F.base);
  }

  /**
   * Register a curved falling stream (a bundle of 1-5 sub-streams for wide mouths) leaving the lip at world point `p`, jetting
   * `bow` metres out from the wall and falling `drop` metres. Returns the point where it lands.
   */
  strand(p: THREE.Vector3, width: number, drop: number, bow: number): THREE.Vector3 {
    const n = Math.max(1, Math.min(5, Math.round(width / 1.3)));
    const tx = this.F.base.elements[0]!;
    const tz = this.F.base.elements[2]!;
    for (let i = 0; i < n; i++) {
      const off = n === 1 ? 0 : (i / (n - 1) - 0.5) * width * 0.78;
      const k = this.streams.length;
      const jitter = 0.8 + 0.4 * ((k * 0.6180339) % 1);
      this.streams.push({
        x: p.x + tx * off, y: p.y, z: p.z + tz * off, nx: this.smp.nx, nz: this.smp.nz,
        drop: drop * (0.94 + 0.06 * jitter), bow: bow * (0.85 + 0.3 * jitter), width: Math.max(0.3, (width / n) * 1.15) * jitter, seed: (k * 7.31) % 50,
      });
    }
    return new THREE.Vector3(p.x + this.smp.nx * bow, p.y - drop, p.z + this.smp.nz * bow);
  }
}

// ───────────────────────────── features ─────────────────────────────

/** Counterfort buttress: three stepped, tapering segments hugging the face plus a corbelled cap. */
function rib(W: WallBuilder, s: number, side: Side, rnd: Rnd): boolean {
  const top = 21 + rnd() * 6;
  const w = 1.7 + rnd() * 0.6;
  let any = false;
  const edges = [-1.2, 8.5, 16.5, top];
  for (let k = 0; k < 3; k++) {
    const y0 = edges[k]!;
    const y1 = edges[k + 1]!;
    if (!W.place(s, side, (y0 + y1) / 2)) continue;
    any = true;
    const prot = [1.35, 1.0, 0.7][k]!;
    const wk = w * (1 - 0.14 * k);
    if (k === 0) W.record('rib', s, side, (y0 + y1) / 2, prot + 0.5);
    W.conc.box(W.F.m(0, 0, prot - 1.9, wk, y1 - y0 + 0.25, 3.8));
    // rust-stained splash-zone band (readable under the storm: darkConcrete goes pure black in the full stack)
    if (k === 0) W.rust.box(W.F.m(0, -(y1 - y0) / 2 + 1.6, prot, wk + 0.3, 0.5, 0.35));
    // iron armour angles bolted down both arrises: the buttress rhythm reads as rusted ribs from far down the gorge
    if (W.ctx.q.density >= 0.4) {
      for (const sg of [-1, 1]) W.decal(W.rust, sg * wk * 0.36, k === 0 ? 0.9 : 0, 0.3, y1 - y0 - (k === 0 ? 1.8 : 0), prot + 0.04);
    }
  }
  if (!W.place(s, side, top + 0.4)) return any;
  W.conc.box(W.F.m(0, 0, -0.35, w + 0.9, 0.9, 3.0));
  W.rust.box(W.F.m(0, -0.62, 0.1, w + 0.7, 0.34, 2.2));
  return any;
}

/** Long cornice beam spanning the gap between two ribs, in short chord pieces so it follows the rough wall. */
function cornice(W: WallBuilder, s0: number, s1: number, side: Side, h: number): void {
  const len = Math.abs(s1 - s0);
  const n = Math.max(1, Math.round(len / 6));
  for (let i = 0; i < n; i++) {
    const s = lerp(s0, s1, (i + 0.5) / n);
    if (!W.place(s, side, h)) continue;
    W.conc.box(W.F.m(0, 0, -0.5, len / n + 0.3, 0.7, 2.6));
  }
}

/** Dark seepage / efflorescence streaks hanging from a point, following the wall in short pieces. */
function seep(W: WallBuilder, s: number, side: Side, h0: number, drop: number, rnd: Rnd): void {
  const nPieces = Math.max(1, Math.round(drop / 2.5));
  const xo = (rnd() - 0.5) * 1.2;
  const wd = 0.3 + rnd() * 0.7;
  for (let i = 0; i < nPieces; i++) {
    const hh = h0 - (i + 0.5) * (drop / nPieces);
    if (hh < 0.2 || !W.place(s, side, hh)) continue;
    W.decal(i % 2 ? W.darkc : W.rust, xo + (rnd() - 0.5) * 0.3, 0, wd * (1 - 0.15 * i), drop / nPieces + 0.2, 0.07 + 0.01 * i);
  }
}

type OutfallKind = 'pipe' | 'culvert' | 'twin' | 'weir';

/** Big drainage outfall: concrete headwall, pipe / box culvert mouth, trash rack, streaming water, splash, mist, audio. */
function outfall(W: WallBuilder, s: number, side: Side, h: number, r: number, kind: OutfallKind, _rnd: Rnd): boolean {
  if (!W.place(s, side, h)) return false;
  const { F, ctx } = W;
  W.record('outfall', s, side, h, kind === 'weir' ? 4.6 : 3.9 + (kind === 'culvert' ? -1.5 : 0));
  const hwX = (kind === 'weir' ? 3.4 : kind === 'culvert' ? 1.5 * r + 1.2 : 1.35 * r + 1.0);
  const hwY = (kind === 'weir' ? 1.3 : kind === 'culvert' ? 1.1 * r + 0.9 : 1.35 * r + 1.0);
  // headwall with a drip course and cap
  W.conc.box(F.m(0, 0, -0.55, hwX * 2, hwY * 2, 2.3));
  W.rust.box(F.m(0, -hwY + 0.2, 0.1, hwX * 2 + 0.3, 0.45, 1.4));
  W.conc.box(F.m(0, hwY + 0.12, 0.2, hwX * 2 + 0.7, 0.36, 1.7));
  W.conc.box(F.m(-hwX - 0.12, 0, 0.15, 0.3, hwY * 2 + 0.2, 1.6));
  W.conc.box(F.m(hwX + 0.12, 0, 0.15, 0.3, hwY * 2 + 0.2, 1.6));
  const ang = Math.PI / 2 + 0.09;
  const detail = ctx.q.detail;
  const seg = Math.max(8, Math.round(12 * detail));
  let lip = F.point(0, -0.3 - r * 0.8, 3.45, new THREE.Vector3());
  let sheetW = r * 1.5 + 0.2;
  if (kind === 'pipe' || kind === 'twin') {
    const offsets = kind === 'twin' ? [-r * 1.1, r * 1.1] : [0];
    const rr = kind === 'twin' ? r * 0.62 : r;
    for (const ox of offsets) {
      W.conc.cyl(F.m(ox, 0, 0.3, 1, 1, 1, 0, ang, 0), rr * 1.03, rr, 3.2, seg, 'none');
      W.conc.torus(F.m(ox, -0.3, 3.5, 1, 1, 1, 0, ang, 0), rr * 1.05, 0.1 + 0.05 * rr, seg, 4);
      // bolted flange collar at the mouth (open ring: the dark inside stays visible)
      W.rust.cyl(F.m(ox, -0.3, 3.22, 1, 1, 1, 0, ang, 0), rr * 1.3, rr * 1.3, 0.2, seg, 'none');
      if (rr > 1.35) for (let a = 0; a < 6; a++) W.rust.box(F.m(ox + Math.cos((a / 6) * Math.PI * 2) * rr * 1.32, -0.3 + Math.sin((a / 6) * Math.PI * 2) * rr * 1.32, 3.4, 0.17, 0.17, 0.2));
      W.carbon.cyl(F.m(ox, -0.2, 2.0, 1, 1, 1, 0, ang, 0), rr * 0.96, rr * 0.96, 0.05, seg, 'both');
      if (rr > 1.2) for (let i = -1; i <= 1; i++) W.rust.box(F.m(ox + i * rr * 0.55, -0.28, 3.55, 0.07, rr * 1.7, 0.07));
    }
    lip = F.point(kind === 'twin' ? r * 1.1 : 0, -0.3 - rr * 0.8, 3.45, new THREE.Vector3());
    sheetW = kind === 'twin' ? r * 1.0 + 0.3 : r * 1.5 + 0.2;
  } else if (kind === 'culvert') {
    // box culvert: dark opening, soffit lip, flap gate hanging open
    W.carbon.box(F.m(0, -0.1, 0.55, r * 2.4, r * 1.55, 0.2));
    W.conc.box(F.m(0, r * 0.8 + 0.1, 1.0, r * 2.6, 0.3, 1.4));
    W.conc.box(F.m(0, -r * 0.8 - 0.1, 1.2, r * 2.6, 0.3, 1.8));
    for (const sx of [-1, 1]) W.conc.box(F.m(sx * (r * 1.3 + 0.1), 0, 1.1, 0.3, r * 1.6, 1.6));
    W.rust.box(F.m(0, r * 0.55, 1.1, r * 2.2, 0.06, 1.2, 0, -0.9, 0));
    for (let i = -1; i <= 1; i++) W.rust.box(F.m(i * r * 0.7, -0.1, 1.55, 0.07, r * 1.5, 0.07));
    lip = F.point(0, -r * 0.8 - 0.15, 1.95, new THREE.Vector3());
    sheetW = r * 2.2;
  } else {
    // weir spill: an open concrete flume mouth with a wide sheet
    W.conc.box(F.m(0, -hwY + 0.2, 1.6, hwX * 1.8, 0.5, 3.4));
    for (const sx of [-1, 1]) W.conc.box(F.m(sx * (hwX * 0.9), 0.1, 1.6, 0.4, 1.4, 3.4));
    W.carbon.box(F.m(0, 0.1, 0.52, hwX * 1.6, 1.4, 0.15));
    lip = F.point(0, -hwY + 0.45, 3.2, new THREE.Vector3());
    sheetW = hwX * 1.6;
  }
  // the water: sheet from the lip down to the river
  const water = W.edgeWater(s, side);
  const drop = Math.max(1.2, lip.y - water + 0.5);
  const bow = Math.min(3.4, 0.9 + drop * 0.1) + (kind === 'weir' ? 0.8 : 0);
  const land = W.strand(lip, sheetW, drop, bow);
  // splash ring and mist at the base, audio source
  const rad = 1.6 + r * 1.3 + (kind === 'weir' ? 2.2 : 0);
  W.rings.push(new THREE.Matrix4().compose(new THREE.Vector3(land.x, water + 0.14, land.z), new THREE.Quaternion(), new THREE.Vector3(rad, 1, rad)));
  ctx.waterfalls.push({ x: lip.x, y: lip.y, z: lip.z, radius: 26 + r * 12, kind: 'waterfall' });
  if (r >= 1.0 || kind === 'weir') ctx.mist.push({ x: land.x, y: water, z: land.z, radius: 4.5 + r * 2.2, height: 4 + r * 1.8, density: 0.3 + 0.08 * Math.min(r, 3) });
  return true;
}

/** Small weep drain: pipe stub, thin streaming ribbon, staining. */
function drain(W: WallBuilder, s: number, side: Side, h: number, rnd: Rnd): boolean {
  if (!W.place(s, side, h)) return false;
  const r = 0.16 + rnd() * 0.22;
  W.record('drain', s, side, h, 1.6);
  const ang = Math.PI / 2 + 0.2;
  W.conc.box(W.F.m(0, 0, -0.3, r * 3.2, r * 3.2, 1.4));
  W.rust.cyl(W.F.m(0, 0, 0.3, 1, 1, 1, 0, ang, 0), r * 1.08, r, 1.0, 8, 'none');
  W.carbon.cyl(W.F.m(0, -0.02, 1.2, 1, 1, 1, 0, ang, 0), r * 0.85, r * 0.85, 0.03, 8, 'top');
  const lip = W.F.point(0, -0.25 - r * 0.7, 1.35, _p.clone());
  const water = W.edgeWater(s, side);
  const drop = Math.max(0.8, lip.y - water + 0.4);
  W.strand(lip, r * 1.7 + 0.1, drop, 0.5 + drop * 0.04);
  W.decal(W.rust, (rnd() - 0.5) * 0.2, -r - 1.2, 0.2 + rnd() * 0.3, 2.2 + rnd() * 2, 0.09);
  return true;
}

/** Vertical rusted ladder (with safety hoops) from y1 down to y0, in short segments that follow the rough face. */
function ladder(W: WallBuilder, s: number, side: Side, x: number, h0: number, h1: number, cage: boolean): void {
  const segLen = 4.6;
  const n = Math.max(1, Math.ceil((h1 - h0) / segLen));
  for (let i = 0; i < n; i++) {
    const a = h0 + (i * (h1 - h0)) / n;
    const b = h0 + ((i + 1) * (h1 - h0)) / n;
    if (!W.place(s, side, (a + b) / 2)) continue;
    if (i === 0) W.record('ladder', s, side, a, 1.1);
    const L = b - a + 0.1;
    for (const dx of [-0.3, 0.3]) W.rust.box(W.F.m(x + dx, 0, 0.42, 0.07, L, 0.07));
    for (let y = -L / 2 + 0.35; y < L / 2; y += 0.8) W.rust.box(W.F.m(x, y, 0.42, 0.6, 0.05, 0.05));
    for (const dy of [-L / 2 + 0.4]) for (const dx of [-0.3, 0.3]) W.rust.box(W.F.m(x + dx, dy, 0.2, 0.07, 0.07, 0.5));
    if (cage && i > 0) {
      W.rust.torus(W.F.m(x, 0.3, 0.55, 1, 1, 1, 0, Math.PI / 2, 0), 0.5, 0.025, 7, 3, Math.PI * 1.35);
      W.rust.box(W.F.m(x, 0, 0.98, 0.04, L, 0.04));
    }
  }
}

/** Grated inspection platform with railings, brackets and an optional lamp. Floor is level. */
function platform(W: WallBuilder, s: number, side: Side, h: number, len: number, rnd: Rnd, lamp: boolean): boolean {
  if (!W.place(s, side, h)) return false;
  const dep = 1.9;
  W.record('platform', s, side, h, dep + 0.2);
  const lv = W.level;
  const P = (x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.Matrix4 => W.F.m(x, y, z, sx, sy, sz, 0, lv, 0);
  W.paint.box(P(0, 0, dep / 2 - 0.3, len, 0.1, dep + 0.6));
  for (const z of [dep - 0.1, 0.1]) W.rust.box(P(0, -0.1, z, len, 0.2, 0.1));
  for (const x of [-len / 2 + 0.1, 0, len / 2 - 0.1]) W.rust.box(P(x, -0.1, dep / 2, 0.1, 0.2, dep));
  // railings: posts, rails, kick plate on the open edges
  for (let x = -len / 2; x <= len / 2 + 0.01; x += len / Math.max(2, Math.round(len / 2.4))) W.rust.box(P(x, 0.58, dep, 0.05, 1.05, 0.05));
  W.rust.box(P(0, 1.1, dep, len, 0.05, 0.05));
  W.rust.box(P(0, 0.62, dep, len, 0.04, 0.04));
  for (const sx of [-1, 1]) {
    W.rust.box(P(sx * len / 2, 0.58, dep / 2, 0.05, 1.05, 0.05));
    W.rust.box(P(sx * len / 2, 1.1, dep / 2, 0.05, 0.05, dep));
  }
  // diagonal brackets back to the wall and hanger rods
  for (const bx of [-len / 2 + 0.4, len / 2 - 0.4]) {
    member(W.rust, W.F.base, bx, -2.0, 0.0, bx, -0.15, dep - 0.2, 0.09, 0.09);
    member(W.rust, W.F.base, bx, 2.2, 0.0, bx, 0.0, dep - 0.2, 0.05, 0.05);
  }
  if (lamp) {
    const lp = W.F.point(len / 2 - 0.3, 2.0, 0.5, new THREE.Vector3());
    W.carbon.box(W.F.m(len / 2 - 0.3, 1.9, 0.3, 0.12, 0.5, 0.12));
    W.sink.emissive('#ffb347', 2.6).sphere(xf(lp.x, lp.y + 0.1, lp.z, 0.2, 0.16, 0.2), 8, 4);
    W.ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#ffae4a', intensity: 90, distance: 20, pulse: (t) => 0.92 + 0.08 * Math.sin(t * 17 + s) });
  }
  void rnd;
  return true;
}

/** Cable tray run along the wall: channel, cable bundles and brackets, in 4 m pieces; occasional sagging loop. */
function tray(W: WallBuilder, s0: number, s1: number, side: Side, h: number, rnd: Rnd): void {
  const n = Math.max(1, Math.round(Math.abs(s1 - s0) / 4));
  for (let i = 0; i < n; i++) {
    const s = lerp(s0, s1, (i + 0.5) / n);
    if (!W.place(s, side, h)) continue;
    if (i === 0) W.record('tray', s, side, h, 1.0);
    const L = Math.abs(s1 - s0) / n + 0.25;
    W.rust.box(W.F.m(0, -0.12, 0.5, L, 0.06, 0.5));
    for (const dz of [0.28, 0.72]) W.rust.box(W.F.m(0, 0.0, dz, L, 0.14, 0.04));
    for (const dz of [0.4, 0.6]) W.carbon.box(W.F.m(0, 0.02, dz, L, 0.07, 0.07));
    for (const sx of [-L / 2 + 0.3, L / 2 - 0.3]) {
      W.rust.box(W.F.m(sx, -0.25, 0.25, 0.06, 0.4, 0.55));
      member(W.rust, W.F.base, sx, -0.6, 0.02, sx, -0.15, 0.72, 0.05, 0.05);
    }
    if (rnd() < 0.18) W.carbon.box(W.F.m((rnd() - 0.5) * L, -0.45, 0.55, 0.06, 0.8, 0.06));
  }
}

/** Pipe rack: three parallel pipes on brackets with flanges and a valve wheel. */
function rack(W: WallBuilder, s0: number, s1: number, side: Side, h: number, rnd: Rnd): void {
  const n = Math.max(1, Math.round(Math.abs(s1 - s0) / 5));
  const rs = [0.34, 0.2];
  const zs = [0.75, 0.6];
  const ys = [0.0, -0.5];
  for (let i = 0; i < n; i++) {
    const s = lerp(s0, s1, (i + 0.5) / n);
    if (!W.place(s, side, h)) continue;
    if (i === 0) W.record('rack', s, side, h, 1.8);
    const L = Math.abs(s1 - s0) / n + 0.2;
    const lv = W.level;
    for (let k = 0; k < 2; k++) {
      const g = k === 1 ? W.rust : W.paint;
      g.cyl(W.F.m(-L / 2, ys[k]!, zs[k]!, 1, 1, 1, 0, 0, -Math.PI / 2), rs[k]!, rs[k]!, L, 7, 'none');
      W.rust.cyl(W.F.m(-L / 2 + 0.2, ys[k]!, zs[k]!, 1, 1, 1, 0, 0, -Math.PI / 2), rs[k]! * 1.28, rs[k]! * 1.28, 0.1, 7, 'none');
    }
    for (const sx of [-L / 2 + 0.5, L / 2 - 0.5]) W.rust.box(W.F.m(sx, -0.55, 0.45, 0.08, 1.4, 0.08));
    void lv;
    if (rnd() < 0.3) {
      W.rust.box(W.F.m(L * 0.15, 0.35, 0.75, 0.06, 0.5, 0.06));
      W.rust.cyl(W.F.m(L * 0.15, 0.62, 0.75, 1, 1, 1, 0, 0, 0), 0.26, 0.26, 0.04, 8, 'both');
    }
  }
}

/** Zig-zag access stair against the wall: treads, stringers, handrails, landings. */
function stair(W: WallBuilder, s: number, side: Side, h0: number, flights: number, rnd: Rnd): void {
  const run = 5.6;
  const rise = 3.9;
  const steps = 13;
  let dir = 1;
  let x0 = -run / 2;
  for (let f = 0; f < flights; f++) {
    const hb = h0 + f * rise;
    if (!W.place(s, side, hb + rise / 2)) continue;
    if (f === 0) W.record('stair', s, side, hb, 2.1);
    const lv = W.level;
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const x = (dir > 0 ? x0 : -x0) + dir * t * run;
      W.rust.box(W.F.m(x, -rise / 2 + t * rise, 0.8, run / steps + 0.02, 0.07, 1.3, 0, lv * 0));
    }
    const xa = dir > 0 ? x0 : -x0;
    const xb = xa + dir * run;
    for (const z of [0.2, 1.4]) member(W.rust, W.F.base, xa, -rise / 2 - 0.2, z, xb, rise / 2 - 0.2, z, 0.1, 0.22);
    // outer handrail
    member(W.rust, W.F.base, xa, -rise / 2 + 1.0, 1.45, xb, rise / 2 + 1.0, 1.45, 0.05, 0.05);
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      W.rust.box(W.F.m(xa + dir * t * run, -rise / 2 + t * rise + 0.5, 1.45, 0.04, 1.0, 0.04));
    }
    // landing at the top of the flight
    W.paint.box(W.F.m(xb + dir * 0.9, rise / 2 - 0.05, 0.8, 1.8, 0.1, 1.5));
    for (const dz of [0.1, 1.5]) W.rust.box(W.F.m(xb + dir * 0.9, rise / 2 - 0.2, dz, 1.8, 0.15, 0.08));
    W.rust.box(W.F.m(xb + dir * 1.8, rise / 2 + 0.5, 0.8, 0.05, 1.0, 1.5));
    x0 = -x0;
    dir = -dir;
  }
  void rnd;
}

/** Rusted lattice footbridge across the canyon (>= 25 m above the water): Pratt truss, deck, rails, abutment bearings. */
function footbridge(W: WallBuilder, s: number, deckH: number, rnd: Rnd): { s: number; deckAbove: number; span: number } | null {
  const ctx = W.ctx;
  const c = ctx.frame(0, s, 0, 0, {} as ReturnType<BuildContext['frame']>);
  const wy = c.y;
  const yAbs = wy + deckH;
  const uL = W.canyon.wallU(s, -1, yAbs);
  const uR = W.canyon.wallU(s, 1, yAbs);
  if (Number.isNaN(uL) || Number.isNaN(uR)) return null;
  const xl = -(uL - 0.8);
  const xr = uR - 0.8;
  const span = xr - xl;
  // bridge-local basis: +X right, Z along travel (-Z forward), origin on the centre line at the water
  const base = new THREE.Matrix4().makeRotationY(c.yaw).setPosition(c.cx, c.cy, c.cz);
  W.sink.x = zoneX(c.cx);
  W.sink.z = ZONE_Z;
  const rust = W.rust;
  const dark = W.paint;
  const conc = W.conc;
  const N = Math.max(8, Math.round(span / 4.6));
  const dx = span / N;
  const th = 2.6;
  const y0 = deckH;
  const zw = 1.3;
  const bm = (x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.Matrix4 =>
    _m.multiplyMatrices(base, xf(x, y, z, sx, sy, sz));
  for (const z of [-zw, zw]) {
    member(rust, base, xl, y0 + th, z, xr, y0 + th, z, 0.32, 0.4);
    member(rust, base, xl, y0 - 0.25, z, xr, y0 - 0.25, z, 0.32, 0.4);
    for (let i = 0; i <= N; i++) {
      const x = xl + i * dx;
      member(rust, base, x, y0 - 0.25, z, x, y0 + th, z, 0.22, 0.26);
      if (i < N) {
        const flip = i < N / 2;
        if (flip) member(rust, base, x, y0 - 0.25, z, x + dx, y0 + th, z, 0.18, 0.2, 0, 0, 1);
        else member(rust, base, x, y0 + th, z, x + dx, y0 - 0.25, z, 0.18, 0.2, 0, 0, 1);
      }
    }
  }
  // deck: floor beams, plank sheet, handrails; sway bracing along the underside
  for (let i = 0; i <= N; i++) {
    const x = xl + i * dx;
    rust.box(bm(x, y0 - 0.45, 0, 0.25, 0.3, zw * 2 + 0.6));
    if (i < N) member(rust, base, x, y0 - 0.45, -zw, x + dx, y0 - 0.45, zw, 0.12, 0.12, 0, 1, 0);
  }
  dark.box(bm((xl + xr) / 2, y0 - 0.25, 0, span, 0.12, zw * 2 + 0.4));
  for (const z of [-zw - 0.3, zw + 0.3]) {
    rust.box(bm((xl + xr) / 2, y0 + 0.95, z, span, 0.06, 0.06));
    for (let i = 0; i <= N; i += 2) rust.box(bm(xl + i * dx, y0 + 0.5, z, 0.05, 1.0, 0.05));
  }
  // abutment pedestals pinned into the walls and a hazard warning lamp on each end
  for (const [x, sg] of [[xl, -1], [xr, 1]] as const) {
    conc.box(bm(x + sg * 1.4, y0 - 0.7, 0, 3.4, 1.8, 3.4));
    W.hazard.box(bm(x + sg * 0.1, y0 + 1.3, 0, 0.2, 0.9, 0.9));
  }
  // top lateral bracing gives it a closed lattice read from below
  for (let i = 0; i < N; i += 2) {
    member(rust, base, xl + i * dx, y0 + th, -zw, xl + (i + 1) * dx, y0 + th, zw, 0.1, 0.1, 0, 1, 0);
    member(rust, base, xl + (i + 1) * dx, y0 + th, -zw, xl + i * dx, y0 + th, zw, 0.1, 0.1, 0, 1, 0);
  }
  void rnd;
  return { s, deckAbove: deckH, span };
}

// ───────────────────────────── module body ─────────────────────────────

export function buildWalls(ctx: BuildContext, canyon: Canyon): WallHandles {
  const W = new WallBuilder(ctx, canyon);
  const dens = ctx.q.density;
  const handles: WallHandles = { footbridge: null, outfalls: 0, drains: 0, platforms: 0, ribs: 0, placed: W.placed };
  const bridgeClear = (s: number, h: number): boolean => !(h > 10 && Math.abs(s - BRIDGE.s) < 17);

  const keep = (i: number, n: number): boolean => ((i * 0.6180339887) % 1) < Math.min(1, dens * (n > 0 ? 1 : 1) + 0.001);

  // 1. counterfort buttresses with cornices (clustered rhythm: stretches of ribs, stretches of plain wall)
  for (const side of [-1, 1] as const) {
    const rnd = ctx.rng(`gorge:ribs:${side}`);
    let s = GORGE_S0 + 18 + rnd() * 10;
    let prev = -1;
    while (s < GORGE_S1 - 20) {
      const cluster = Math.sin(s * 0.011 + side * 1.9) + Math.sin(s * 0.0043) * 0.6;
      const gap = cluster > 0 ? 19 + rnd() * 9 : 52 + rnd() * 26;
      if (rnd() < 0.3 + dens * 0.7 && bridgeClear(s, 24)) {
        if (rib(W, s, side, rnd)) {
          handles.ribs++;
          if (prev > 0 && s - prev < 30 && cluster > 0) cornice(W, prev, s, side, 22.4);
          prev = s;
        }
      }
      s += gap;
    }
  }

  // 2. drainage outfalls (big) and weep drains (small), streaming water
  const outs: Array<{ s: number; side: Side; h: number; r: number; k: OutfallKind }> = [
    { s: 2392, side: -1, h: 13, r: 1.0, k: 'culvert' }, { s: 2468, side: -1, h: 7, r: 1.9, k: 'pipe' },
    { s: 2545, side: 1, h: 15, r: 1.2, k: 'twin' }, { s: 2603, side: -1, h: 10, r: 1.6, k: 'pipe' },
    { s: 2696, side: 1, h: 8, r: 2.2, k: 'pipe' }, { s: 2735, side: -1, h: 6, r: 1.3, k: 'weir' },
    { s: 2846, side: 1, h: 12, r: 1.5, k: 'pipe' }, { s: 2962, side: 1, h: 14, r: 1.0, k: 'culvert' },
    { s: 3140, side: -1, h: 8, r: 1.8, k: 'pipe' }, { s: 3218, side: 1, h: 11, r: 1.3, k: 'weir' },
    { s: 3296, side: -1, h: 15, r: 1.5, k: 'pipe' }, { s: 3372, side: 1, h: 7, r: 2.0, k: 'pipe' },
  ];
  outs.forEach((o, i) => {
    if (!bridgeClear(o.s, o.h) || !keep(i + 1, outs.length)) return;
    const rnd = ctx.rng(`gorge:outfall:${o.s}`);
    if (outfall(W, o.s, o.side, o.h, o.r, o.k, rnd)) {
      handles.outfalls++;
      seep(W, o.s + (rnd() - 0.5) * 6, o.side, o.h - 2, o.h - 2.4, rnd);
    }
  });
  {
    const rnd = ctx.rng('gorge:drains');
    const nD = Math.round(18 * dens);
    for (let i = 0; i < nD; i++) {
      const s = GORGE_S0 + 10 + rnd() * (GORGE_S1 - GORGE_S0 - 20);
      const side = (rnd() < 0.5 ? -1 : 1) as Side;
      const h = 4 + rnd() * 18;
      if (!bridgeClear(s, h)) continue;
      if (drain(W, s, side, h, rnd)) handles.drains++;
    }
    const nS = Math.round(26 * dens);
    for (let i = 0; i < nS; i++) {
      const s = GORGE_S0 + 6 + rnd() * (GORGE_S1 - GORGE_S0 - 12);
      const side = (rnd() < 0.5 ? -1 : 1) as Side;
      const h = 6 + rnd() * 18;
      if (bridgeClear(s, h)) seep(W, s, side, h, 3 + rnd() * 7, rnd);
    }
  }

  // 3. inspection platforms with ladders and lamps
  const plats: Array<{ s: number; side: Side; h: number; len: number }> = [
    { s: 2362, side: 1, h: 6.5, len: 6.4 }, { s: 2566, side: 1, h: 7.2, len: 7.0 }, { s: 2626, side: -1, h: 6.0, len: 6.0 },
    { s: 2715, side: -1, h: 9.5, len: 7.4 }, { s: 2858, side: -1, h: 7.5, len: 6.0 }, { s: 3095, side: -1, h: 6.5, len: 5.6 },
    { s: 3262, side: -1, h: 7.0, len: 7.0 }, { s: 3424, side: 1, h: 6.2, len: 6.0 },
  ];
  plats.forEach((p, i) => {
    if (!bridgeClear(p.s, p.h) || !keep(i + 3, plats.length)) return;
    const rnd = ctx.rng(`gorge:plat:${p.s}`);
    if (platform(W, p.s, p.side, p.h, p.len, rnd, i % 2 === 0)) {
      handles.platforms++;
      if (i % 2 === 1 || dens > 0.7) ladder(W, p.s + 1.2, p.side, p.len / 2 - 0.9, 1.8, p.h - 0.2, p.h > 9);
    }
  });

  // 4. cable trays and pipe racks (long horizontal runs)
  const runs: Array<{ s0: number; s1: number; side: Side; h: number; kind: 'tray' | 'rack' }> = [
    { s0: 2585, s1: 2625, side: 1, h: 5.4, kind: 'rack' }, { s0: 2610, s1: 2670, side: -1, h: 3.8, kind: 'tray' },
    { s0: 2868, s1: 2912, side: 1, h: 4.4, kind: 'tray' }, { s0: 3225, s1: 3268, side: -1, h: 3.9, kind: 'tray' },
    { s0: 3380, s1: 3420, side: -1, h: 6.0, kind: 'rack' },
  ];
  runs.forEach((r, i) => {
    if (!keep(i + 5, runs.length)) return;
    const rnd = ctx.rng(`gorge:run:${r.s0}`);
    if (r.kind === 'tray') tray(W, r.s0, r.s1, r.side, r.h, rnd);
    else rack(W, r.s0, r.s1, r.side, r.h, rnd);
  });

  // 5. access stair
  if (dens >= 0.5) stair(W, 2308, 1, 3.4, 2, ctx.rng('gorge:stairA'));

  // 6. the rusted footbridge above the canyon (36 m over the water)
  handles.footbridge = footbridge(W, 3238, 36, ctx.rng('gorge:footbridge'));

  // ── water: every stream in ONE mesh (camera-facing curved ribbons), foam rings in another ──
  const owned: Array<{ dispose(): void }> = [];
  const meshes: THREE.Mesh[] = [];
  if (W.streams.length > 0) {
    const g = buildStreamGeometry(W.streams);
    const mat = createStreamMaterial(ctx.fx.time);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'gorge:wallWater';
    mesh.renderOrder = 2;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    ctx.root.add(mesh);
    meshes.push(mesh);
    owned.push(g, mat);
  }
  if (W.rings.length > 0) {
    const ringBase = buildRingGeometry(0.35, Math.max(12, Math.round(18 * ctx.q.detail)), 1);
    const items = W.rings.map((matrix) => ({ geo: ringBase, matrix }));
    const g = mergeWithMatrices(items);
    ringBase.dispose();
    if (g) {
      const mat = createFoamRingMaterial(ctx.fx.time, { since: newUniform(0), life: newUniform(1) });
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = 'gorge:wallFoam';
      mesh.renderOrder = 3;
      mesh.castShadow = false;
      ctx.root.add(mesh);
      meshes.push(mesh);
      owned.push(g, mat);
    }
  }
  ctx.addDynamic({
    update() {},
    dispose() {
      for (const m of meshes) m.removeFromParent();
      for (const o of owned) o.dispose();
      meshes.length = 0;
      owned.length = 0;
    },
  });
  return handles;
}
