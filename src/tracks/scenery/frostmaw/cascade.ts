/**
 * Meltwater switchbacks and the open water: the terrace steps (two 8 m drops), the Meltwater Cascade (a 16 m staircase between
 * two hairpins), Skerry Bay and the home glide.
 *
 *  - Meltwater streams: beside every drop of the plan a fall pours out of a notch in the cliff and runs down its actual face to the
 *    water, in ragged strands, with ice lumps framing the notch, a pool of foam at the foot, a standing mist volume (constant
 *    density) and an ambience emitter.
 *  - Skerries: jagged dark rock islets with snow caps and broken ice skirts outside the bay's channel (clear of the Ice-Bridge
 *    Vault's mouth), each with a beacon on a small frame so the water's edge reads in the dark.
 *  - The far water: stranded bergs, rock stacks, natural ice arches and shore lights out beyond the channel in the open
 *    stretches (the bay and the home glide), so the fjord has scale there.
 *  - Ramp lips: every wood and stone ramp of the main loop carries a lit lip line and lip lamps (gameplay/ramps.ts; the reef
 *    swells have their lip posts in strait.ts), so a jump is a lit line against the black water.
 */
import * as THREE from 'three/webgpu';
import { FROST_SECRET_SPOTS } from '../../layouts/frostmaw/landmarks';
import type { TrackSpline } from '../../TrackSpline';
import { LFrame } from '../dynamic/propGeo';
import { fbm3 } from '../kit/noise';
import type { BuildContext, SceneryModule } from '../kit/types';
import { crag } from './forms';
import { BillowBatch, PadBatch, StrandBatch, waterAt } from './gameplay/curtains';
import { member } from './gameplay/truss';
import { PAL, Owned, clearIceAt, mainFrame, paintAt, shared, smooth01, worldMesh } from './kit';
import { lantern } from './lantern';
import { billowMaterial, fallMaterial, poolFoamMaterial } from './materials';
import { OUTCROPS } from './outcrops';
import { planMarkers } from './plan';
import { lamp, wallPoint } from './props';
import { sharedOf } from './secrets/kit';
import { boulder, floeSlab, icicleAt, shard } from './shapes';

export const STREAM_RANGES: ReadonlyArray<readonly [number, number]> = [[1478, 2008], [3765, 4342]];
export const BAY_RANGE: readonly [number, number] = [3115, 3760];
/** Least clear water (m) between a skerry's footprint and the edge of the channel. */
export const SKERRY_CLEAR = 2.5;

const vault = FROST_SECRET_SPOTS.find((x) => x.id === 'vault')!;
const inVault = (s: number, side: 1 | -1): boolean =>
  side === vault.side && ((s > vault.mouth[0] - 25 && s < vault.mouth[1] + 25) || (s > vault.rejoin[0] - 25 && s < vault.rejoin[1] + 5));

/** How far the water at the foot of the `side` wall lies over the centre line's, m: the bank of the channel. */
function edgeRise(ctx: BuildContext, s: number, side: 1 | -1): number {
  const f = mainFrame(ctx, s, 0, 0);
  return mainFrame(ctx, s, side * f.halfWidth, 0).y - f.cy;
}

/**
 * A strip of falling water laid down the cliff's own face: rows follow the wall from the notch at height H to the water, or
 * over the share `from`..`to` of that way, so that a stream can come down it in broken steps.
 */
function runDown(
  ctx: BuildContext, batch: StrandBatch, s: number, side: 1 | -1, H: number, width: number, proud: number, strength: number, seed: number,
  from = 0, to = 1,
): boolean {
  const water = mainFrame(ctx, s, 0, 0).cy;
  const edge = edgeRise(ctx, s, side);
  const levels = Math.max(7, Math.round(18 * (to - from)) + 1);
  const line: Array<{ x: number; y: number; z: number; nx: number; nz: number }> = [];
  for (let i = 0; i < levels; i++) {
    const k = from + (to - from) * (i / (levels - 1));
    const h = edge + (H - edge) * (1 - k) + 0.12;
    const w = wallPoint(ctx, s + Math.sin(k * 5 + seed) * 0.4 * k, side, Math.max(edge + 0.35, h));
    if (!w) return false;
    // the water never climbs back into the rock: each row stands at least as far out as the one above it
    const prev = line[line.length - 1];
    let x = w.x + w.nx * (proud + 0.5 * k); let z = w.z + w.nz * (proud + 0.5 * k);
    if (prev && (x - prev.x) * w.nx + (z - prev.z) * w.nz < 0) { x = prev.x + w.nx * 0.06; z = prev.z + w.nz * 0.06; }
    line.push({ x, y: water + h, z, nx: w.nx, nz: w.nz });
  }
  // the face's lumps are smoothed out of the water's line (never back behind them): it bends, it does not zigzag
  for (let pass = 0; pass < 2; pass++) {
    const was = line.map((p) => ({ x: p.x, z: p.z }));
    for (let i = 1; i + 1 < line.length; i++) {
      const p = line[i]!;
      const x = (was[i - 1]!.x + 2 * was[i]!.x + was[i + 1]!.x) / 4; const z = (was[i - 1]!.z + 2 * was[i]!.z + was[i + 1]!.z) / 4;
      const back = Math.max(0, (was[i]!.x - x) * p.nx + (was[i]!.z - z) * p.nz);
      p.x = x + p.nx * back; p.z = z + p.nz * back;
    }
  }
  batch.path(line.map((p, i) => {
    const k = from + (to - from) * (i / (levels - 1));
    const half = (width / 2) * (0.55 + 0.95 * k) * (0.82 + 0.34 * Math.sin(k * 8 + seed * 2));
    // it writhes between the lumps of its gully
    const sway = Math.sin(k * 4.7 + seed * 3.1) * width * 0.11;
    return { x: p.x - p.nz * sway, y: p.y, z: p.z + p.nx * sway, sx: -p.nz * half, sz: p.nx * half };
  }), strength, seed);
  return true;
}

type P3 = [number, number, number];

/**
 * A point `proud` metres out from the wall's face (negative: bedded inside it) at distance `s`, height `h` over the water,
 * never nearer the channel than 0.3 m.
 */
function onFace(ctx: BuildContext, s: number, side: 1 | -1, h: number, proud: number): { p: P3; nx: number; nz: number } | null {
  const edge = edgeRise(ctx, s, side);
  const w = wallPoint(ctx, s, side, Math.max(edge + 0.35, h));
  if (!w) return null;
  const out = Math.min(proud, w.d - 0.3);
  return { p: [w.x + w.nx * out, mainFrame(ctx, s, 0, 0).cy + h, w.z + w.nz * out], nx: w.nx, nz: w.nz };
}

/**
 * A rounded swelling of ice grown out of the face: `rows` x `cols` points of it laid into the glacier's own ice and snow with
 * smooth normals, so it reads as part of the cliff's fluting. Its outermost rows and columns lie bedded in the face.
 */
function faceSwell(
  ctx: BuildContext, rows: number, cols: number, water: number, point: (r: number, c: number) => ReturnType<typeof onFace>,
): P3 | null {
  const pts: P3[] = [];
  let nx = 0; let nz = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const q = point(r, c);
      if (!q) return null;
      pts.push(q.p);
      if (r === rows >> 1 && c === cols >> 1) { nx = q.nx; nz = q.nz; }
    }
  }
  const at = (r: number, c: number): P3 => pts[r * cols + c]!;
  const mr = rows >> 1; const mc = cols >> 1;
  const mid = at(mr, mc);
  // (turned to look out of the wall whichever way along it the columns run)
  const u = at(mr, mc + 1).map((v, i) => v - at(mr, mc - 1)[i]!) as P3;
  const v = at(mr + 1, mc).map((q, i) => q - at(mr - 1, mc)[i]!) as P3;
  const flip = (u[1] * v[2] - u[2] * v[1]) * nx + (u[2] * v[0] - u[0] * v[2]) * 0.1 + (u[0] * v[1] - u[1] * v[0]) * nz < 0;
  const g = ctx.kit.terrain('yachtWhite', mid[0], mid[2]);
  g.waterY = water;
  g.grid(rows, cols, pts.flat(), { flip });
  return mid;
}

/**
 * One side of a stream's gully: a rounded rib of ice standing out of the face beside the water from the notch to under the
 * surface, swelling and pinching, so the water lies recessed between two of them. `at(k)` is where the rib's inner edge runs at
 * share k of the way down, `way` the side of the water it stands on.
 */
function gullyRib(ctx: BuildContext, rnd: () => number, side: 1 | -1, H: number, edge: number, way: 1 | -1, at: (k: number) => number): void {
  const rows = 14; const cols = 6;
  const ph = [rnd() * 6, rnd() * 6, rnd() * 6, rnd() * 6];
  const rough = Array.from({ length: rows * cols }, () => [rnd() - 0.5, rnd() - 0.5] as const);
  const s0 = at(0.5);
  faceSwell(ctx, rows, cols, mainFrame(ctx, s0, 0, 0).cy, (r, c) => {
    const k = r / (rows - 1);
    const u = c / (cols - 1);
    const h = r === rows - 1 ? edge - 1.4 : edge + (H + 2.2 - edge) * (1 - k);
    const end = r === 0 ? 0 : r === 1 ? 0.55 : 1;
    const swell = 0.5 + 0.5 * Math.sin(k * 15 + ph[0]!) * Math.sin(k * 6.4 + ph[1]!);
    const thick = (1.0 + 1.5 * (0.5 + 0.5 * Math.sin(k * 9.5 + ph[2]!)) + k * 0.7) * (0.35 + 0.65 * end);
    const out = (0.4 + swell * 1.15 + k * 0.4) * end;
    const prof = Math.pow(Math.sin(Math.PI * u), 0.62);
    const j = rough[r * cols + c]!;
    const inner = c > 0 && c < cols - 1 ? 1 : 0.25;
    return onFace(ctx, at(k) + way * thick * (u * 1.3 - 0.1) + j[0] * 0.45 * inner + Math.sin(k * 11 + ph[3]!) * 0.25,
      side, h + j[1] * 0.75 * inner * end, -0.45 + (out + 0.45) * prof * (1 + j[0] * 0.5 * inner));
  });
}

/**
 * A bulge of ice across the gully, grown out of the face: a sloping crown, a rounded lip, and a belly that tapers back into the
 * cliff `deep` times as far under it. Under a break in the stream the water of the step above bursts on it; over the notch it
 * is the brow the water comes out from under.
 */
function gullyLedge(
  ctx: BuildContext, rnd: () => number, side: 1 | -1, s: number, h: number, half: number, deep = 1,
): { x: number; y: number; z: number; nx: number; nz: number } | null {
  const cols = 8;
  const profile: ReadonlyArray<readonly [dh: number, out: number]> = [[1.25, -0.45], [0.5, 0.62], [0, 1], [-0.65, 0.84], [-1.5, 0.34], [-2.7, -0.4]];
  const ph = rnd() * 6;
  const rough = Array.from({ length: profile.length * cols }, () => [rnd() - 0.5, rnd() - 0.5] as const);
  const lip = 0.85 + rnd() * 0.75;
  const mid = faceSwell(ctx, profile.length, cols, mainFrame(ctx, s, 0, 0).cy, (r, c) => {
    const k = c / (cols - 1);
    const end = Math.pow(Math.sin(Math.PI * (0.02 + 0.96 * k)), 0.55);
    const [dh, out] = profile[r]!;
    const j = rough[r * cols + c]!;
    const drop = dh < 0 ? deep : 1;
    return onFace(ctx, s + (k - 0.5) * (half * 2 + 1.8) + j[0] * 0.4, side,
      h + dh * drop * (0.35 + 0.65 * end) + Math.sin(k * 9 + ph) * 0.28 + j[1] * 0.4,
      out > 0 ? -0.3 + (out * lip + 0.3) * end * (1 + j[0] * 0.55) : out);
  });
  if (!mid) return null;
  const w = wallPoint(ctx, s, side, Math.max(edgeRise(ctx, s, side) + 0.35, h));
  return w ? { x: mid[0], y: mainFrame(ctx, s, 0, 0).cy + h, z: mid[2], nx: w.nx, nz: w.nz } : null;
}

/** A stream does not come down behind a basalt buttress: it is moved along the wall to just past it. */
function clearOfOutcrops(s: number, side: 1 | -1): number {
  for (const [at, on, , along] of OUTCROPS) {
    const keep = along * 1.45 + 7;
    if (on === side && Math.abs(s - at) < keep) return at + (s < at ? -keep : keep);
  }
  return s;
}

/** How far along the wall a stream's fall is jittered from the middle of its drop, either way (m). */
const STREAM_JITTER_M = 5;

/**
 * Where the cascade's water streams can come down: for each side, the middle of each drop and either end of its jitter, moved
 * past any outcrop as the stream itself is.
 */
export function streamPlaces(spline: TrackSpline): Array<{ side: 1 | -1; s: number }> {
  return planMarkers(spline).drops
    .filter((run) => STREAM_RANGES.some(([a, b]) => run.s0 >= a && run.s1 <= b))
    .flatMap((run) => ([-1, 1] as const).flatMap((side) => [-1, 0, 1].map((j) => ({ side, s: clearOfOutcrops((run.s0 + run.s1) / 2 + j * STREAM_JITTER_M, side) }))));
}

function streams(ctx: BuildContext, rnd: () => number, owned: Owned): number {
  const plan = planMarkers(ctx.spline);
  const batch = new StrandBatch();
  const pads = new PadBatch();
  const billows = new BillowBatch();
  let n = 0;
  for (const run of plan.drops) {
    if (!STREAM_RANGES.some(([a, b]) => run.s0 >= a && run.s1 <= b)) continue;
    for (const side of [-1, 1] as const) {
      const s = clearOfOutcrops((run.s0 + run.s1) / 2 + (rnd() - 0.5) * 2 * STREAM_JITTER_M, side);
      const H = Math.max(10, Math.min(22, 10 + (run.s1 - run.s0) * 0.1));
      const w = wallPoint(ctx, s, side, H);
      if (!w) continue;
      const width = 3.4 + rnd() * 3.4;
      const seed = rnd() * 7;
      // it comes down in two or three broken steps, each starting off to one side of where the one above struck
      const cuts = [0, 0.28 + rnd() * 0.16, 0.6 + rnd() * 0.16, 1];
      const ats = [s];
      for (let j = 1; j + 1 < cuts.length; j++) ats.push(ats[j - 1]! + (rnd() < 0.5 ? -1 : 1) * width * (0.3 + rnd() * 0.4));
      const edge = edgeRise(ctx, s, side);
      let ran = false;
      for (let j = 0; j + 1 < cuts.length; j++) {
        const at = ats[j]!;
        const from = Math.max(0, cuts[j]! - 0.03);
        if (j > 0) {
          // a ledge of ice takes the step above, and the water bursts on it
          const ledge = gullyLedge(ctx, rnd, side, (at + ats[j - 1]!) / 2, edge + (H - edge) * (1 - cuts[j]!) - 0.3, width * 0.62);
          if (ledge) {
            for (let n = 0; n < 2; n++) {
              const r = width * (0.12 + rnd() * 0.14);
              const along = (rnd() - 0.5) * width * 0.9;
              billows.add(ledge.x + ledge.nx * (0.1 + rnd() * 0.5) - ledge.nz * along, ledge.y + 0.3 + rnd() * 0.7,
                ledge.z + ledge.nz * (0.1 + rnd() * 0.5) + ledge.nx * along, r * 1.2, r * 0.95, r * 1.1, rnd() * 6);
            }
          }
        }
        if (!runDown(ctx, batch, at, side, H, width * (0.7 + j * 0.2), 0.42, 0.98 - j * 0.08, seed + j * 1.7, from, cuts[j + 1]!)) continue;
        runDown(ctx, batch, at + (rnd() - 0.5), side, H, width * (1.25 + j * 0.25), 0.3, 0.34, seed + j * 2.9 + 1, from, cuts[j + 1]!);
        ran = true;
      }
      if (!ran) continue;
      runDown(ctx, batch, s + width * (0.5 + rnd() * 0.3), side, H - 2 - rnd() * 2, width * 0.34, 0.55, 0.66, seed + 2.3, 0.15 + rnd() * 0.2, 1);
      // the gully it runs in: a broken rib of ice standing out of the face along each side of it, following its steps
      const jog = (k: number): number => {
        let j = 0;
        while (j + 2 < cuts.length && k > cuts[j + 1]!) j++;
        const next = j + 2 < cuts.length ? smooth01((k - cuts[j + 1]! + 0.1) / 0.2) : 0;
        const prev = j > 0 ? 1 - smooth01((k - cuts[j]! + 0.1) / 0.2) : 0;
        return ats[j]! + ((ats[j + 1] ?? ats[j]!) - ats[j]!) * next + ((ats[j - 1] ?? ats[j]!) - ats[j]!) * prev;
      };
      for (const way of [-1, 1] as const) gullyRib(ctx, rnd, side, H, edge, way, (k) => jog(k) + way * width * (0.42 + 0.3 * k) + way * 0.4);
      // the notch the water pours from: a brow of ice over it, which the water comes out from under, and icicles along its lip
      const tx = -w.nz; const tz = w.nx;
      const water = mainFrame(ctx, s, 0, 0).cy;
      gullyLedge(ctx, rnd, side, s, edge + (H - edge) + 1.35, width * 0.75, 0.55);
      const frost = ctx.kit.custom(shared(ctx).ice, w.x, w.z, false);
      for (let k = -1; k <= 1; k += 0.28) {
        const len = 0.5 + rnd() * rnd() * 2.6;
        icicleAt(frost, w.x + tx * k * width * 0.8 + w.nx * 0.85, w.y + 0.75, w.z + tz * k * width * 0.8 + w.nz * 0.85, 0.12 + len * 0.08, len, 4);
      }
      const base = wallPoint(ctx, s, side, edge + 0.35);
      if (base) {
        const under = waterAt(ctx, 0, s);
        for (let k = 0; k < 4; k++) {
          pads.lay(under, 0.13 + k * 0.012, base.x + base.nx * (1.0 + rnd() * 2.2) + tx * (rnd() - 0.5) * width * 1.8,
            base.z + base.nz * (1.0 + rnd() * 2.2) + tz * (rnd() - 0.5) * width * 1.8, 1.0 + rnd() * 2, 0.9 + rnd() * 1.4, rnd() * 6);
        }
        for (let n = 0; n < 4; n++) {
          const r = 0.7 + rnd() * rnd() * 1.4;
          const x = base.x + base.nx * (0.8 + rnd() * 1.2) + tx * (rnd() - 0.5) * width * 1.3;
          const z = base.z + base.nz * (0.8 + rnd() * 1.2) + tz * (rnd() - 0.5) * width * 1.3;
          billows.add(x, under(x, z) + r * (0.2 + rnd() * 0.5), z, r * 1.4, r * (0.7 + rnd() * 0.5), r * 1.2, rnd() * 6, under(x, z));
        }
      }
      ctx.waterfalls.push({ x: w.x, y: water + edge + 2, z: w.z, radius: 60, kind: 'waterfall' });
      ctx.mist.push({ x: w.x + w.nx * 4, y: water + edge, z: w.z + w.nz * 4, radius: 11, height: 7, density: 0.26 });
      lamp(ctx, w.x + w.nx * 3, water + edge + 4, w.z + w.nz * 3, PAL.iceGlow, 220, 32, rnd, { volumetric: 0.12 });
      n++;
    }
  }
  if (n > 0) {
    const mesh = new THREE.Mesh(batch.build(), owned.own(fallMaterial(ctx.fx.time, 'frostmaw:melt')));
    mesh.renderOrder = 4;
    mesh.userData.nonSolid = true;
    worldMesh(ctx, owned, mesh, 'frostmaw:falls', { cull: 520 });
  }
  if (!pads.empty) {
    const mesh = new THREE.Mesh(pads.build(), owned.own(poolFoamMaterial(ctx.fx.time, 'frostmaw:meltFoam')));
    mesh.renderOrder = 2;
    mesh.userData.nonSolid = true;
    worldMesh(ctx, owned, mesh, 'frostmaw:fallFoam', { cull: 420 });
  }
  if (!billows.empty) {
    const mesh = new THREE.Mesh(billows.build(), owned.own(billowMaterial(ctx.fx.time, 'frostmaw:fallSpray')));
    mesh.renderOrder = 6;
    mesh.userData.nonSolid = true;
    worldMesh(ctx, owned, mesh, 'frostmaw:fallSpray', { cull: 420 });
  }
  return n;
}

/** A skerry: its main-line s, its side, the offset from the line (m, signed to its side), the islet's footprint radius (m) and the channel's half width there. */
export interface SkerrySite { s: number; side: 1 | -1; u: number; x: number; z: number; radius: number; halfWidth: number }

/** A jagged islet of dark rock filling `rx` x `rz`, `hy` high over the water at `wy`, with a snow cap and an ice skirt. */
function islet(ctx: BuildContext, rnd: () => number, x: number, wy: number, z: number, rx: number, rz: number, hy: number, seed: number, ashore = false): void {
  const m = (ox: number, y: number, oz: number, sx: number, sy: number, sz: number, tilt = 0): THREE.Matrix4 => new THREE.Matrix4().compose(
    new THREE.Vector3(x + ox, y, z + oz), new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, rnd() * 6, tilt * 0.6)), new THREE.Vector3(sx, sy, sz),
  );
  const rock = ctx.kit.terrain('rock', x, z);
  rock.waterY = ashore ? -1000 : wy;
  boulder(rock, m(0, wy - 0.7, 0, rx * 0.78, 2.4, rz * 0.78), seed, 0.34);
  boulder(rock, m(-rx * 0.18, wy + hy * 0.3, rz * 0.08, rx * 0.46, hy * 0.46, rz * 0.44, 0.15), seed + 5, 0.4);
  boulder(rock, m(rx * 0.32, wy + hy * 0.12, -rz * 0.24, rx * 0.3, hy * 0.32, rz * 0.3, -0.2), seed + 9, 0.42);
  shard(rock, m(-rx * 0.14, wy + hy * 0.2, rz * 0.02, 1, 1, 1, 0.08), Math.min(rx, rz) * 0.34, 0.25, hy * 0.95, 6, rnd, 0.28);
  const ice = clearIceAt(ctx, x, z, wy);
  const n = Math.max(6, Math.round((rx + rz) * 0.75));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.4;
    // (an outcrop up on the shore has no floes about it: they go under its foot, where a ring of them hung in the air)
    floeSlab(ice, m(Math.cos(a) * rx * 0.8, wy - (ashore ? 3.4 : 0.28), Math.sin(a) * rz * 0.8, 1, 1, 1, (rnd() - 0.5) * 0.22),
      Math.min(rx, rz) * (0.16 + rnd() * 0.12), 0.5 + rnd() * 0.5, 6, rnd);
  }
}

/** A lantern on a small steel tripod, its glass centred at (x, y, z). */
function beacon(ctx: BuildContext, x: number, y: number, z: number, rnd: () => number): void {
  const steel = paintAt(ctx, 'yellow', x, z);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    member(steel, x + Math.cos(a) * 0.85, y - 2.2, z + Math.sin(a) * 0.85, x + Math.cos(a) * 0.2, y - 0.4, z + Math.sin(a) * 0.2, 0.15);
  }
  lantern({ frame: paintAt(ctx, 'steel', x, z), glow: ctx.kit.emissive(PAL.lantern, 3.4, x, z) }, x, y, z, 0.42);
  lamp(ctx, x, y, z, PAL.lantern, 300, 46, rnd, { volumetric: 0.25 });
}

const SKERRY_DRAWS = 354;

function skerries(ctx: BuildContext, rnd: () => number): SkerrySite[] {
  const sites: SkerrySite[] = [];
  const step = 52 / ctx.q.density;
  for (let s = BAY_RANGE[0]; s < BAY_RANGE[1]; s += step * (0.7 + rnd() * 0.6)) {
    const side = rnd() < 0.5 ? -1 : 1;
    if (inVault(s, side)) continue;
    const f0 = mainFrame(ctx, s, 0, 0);
    const rx = 4 + rnd() * 7; const rz = rx * (0.7 + rnd() * 0.6); const hy = 3 + rnd() * 4;
    // the whole footprint stays outside the channel: at least SKERRY_CLEAR metres between the islet and the water's edge
    const u = side * (f0.halfWidth + SKERRY_CLEAR + Math.max(rx, rz) + rnd() * 14);
    const f = mainFrame(ctx, s, u, 0);
    const g = ctx.ground.heightAt(f.x, f.z);
    if (g > f0.cy + 1.5) continue; // land already: no islet needed
    // (the bay's raised ledge route runs over the shore: no islet, rock or beacon reaches up into it)
    if (sharedOf(ctx).clear.blockedColumn(f.x, f.z, f0.cy - 3, f0.cy + hy * 1.2 + 3, Math.max(rx, rz) + 1.5, 0, s)) continue;
    islet(ctx, rnd, f.x, f0.cy, f.z, rx, rz, hy, s * 0.13);
    beacon(ctx, f.x - rx * 0.14, f0.cy + hy * 1.18 + 1.0, f.z + rz * 0.02, rnd);
    sites.push({ s, side, u, x: f.x, z: f.z, radius: Math.max(rx, rz), halfWidth: f0.halfWidth });
  }
  return sites;
}

/** A natural ice arch standing out on the water or the shore, `span` wide and `h` high, facing along `yaw`. */
function iceArch(ctx: BuildContext, x: number, y: number, z: number, yaw: number, span: number, h: number, seed: number): void {
  const F = new LFrame(x, y, z, yaw);
  const N = 18; const RING = 7;
  const pts = new Float32Array((N + 1) * (RING + 1) * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const k = i / N;
    const th = Math.PI * k;
    const cu = (Math.cos(th) < 0 ? 1 : -1) * Math.pow(Math.abs(Math.cos(th)), 0.6) * (span / 2);
    const ch = -3 + Math.pow(Math.max(0, Math.sin(th)), 0.5) * (h + 3) + 2.4 * (fbm3(k * 6 + seed, 1.7, 3, 2) - 0.5) * Math.sin(th);
    const nth = Math.atan2(ch - h * 0.3, cu === 0 ? 1e-4 : cu);
    for (let j = 0; j <= RING; j++) {
      const a = (j / RING) * Math.PI * 2;
      const swell = 1 + 0.9 * Math.pow(Math.max(0, 1 - Math.sin(th)), 2.5);
      const n = fbm3(k * 9 + Math.cos(a) * 1.5 + seed, Math.sin(a) * 1.5, 2.2, 3);
      const r = h * 0.115 * swell * (0.45 + n * 1.15);
      F.point(cu + Math.cos(nth) * Math.cos(a) * r, ch + Math.sin(nth) * Math.cos(a) * r, Math.sin(a) * r * 1.3, p);
      pts.set([p.x, p.y, p.z], (i * (RING + 1) + (j % (RING + 1))) * 3);
    }
  }
  const g = ctx.kit.terrain('yachtWhite', x, z);
  g.waterY = y;
  g.grid(N + 1, RING + 1, pts, { closeCols: true, flip: false });
}

/** Out beyond the channel in the open stretches: stranded bergs, rock stacks, ice arches and shore lights. */
function farWater(ctx: BuildContext, rnd: () => number, skerrySites: readonly SkerrySite[]): number {
  const clear = sharedOf(ctx).clear;
  let n = 0;
  const free = (x: number, y: number, z: number, r: number, s: number): boolean =>
    !clear.blockedColumn(x, z, y - 3, y + 22, Math.min(16, r * 1.25 + 3), -1, s) && skerrySites.every((k) => Math.hypot(k.x - x, k.z - z) > k.radius + r + 2);
  const density = Math.max(0.55, ctx.q.density);
  for (const [a, b] of [[3112, 3320], [3440, 3750], [4350, 4560]] as const) {
    for (const side of [-1, 1] as const) {
      for (let s = a + rnd() * 20; s < b; s += (36 + rnd() * 28) / density) {
        if (inVault(s, side)) continue;
        const f0 = mainFrame(ctx, s, 0, 0);
        const r = 3 + rnd() * rnd() * 8;
        const u = side * (f0.halfWidth + 9 + r * 1.3 + rnd() * 46);
        const f = mainFrame(ctx, s, u, 0);
        if (!free(f.x, f0.cy + 2, f.z, r, s)) continue;
        const g = ctx.ground.heightAt(f.x, f.z);
        if (g > f0.cy + 13) continue; // up inside a hillside
        // it stands on the lowest ground under its footprint: footed at its middle's height it hung over the downhill side
        let low = g > -900 ? g : f0.cy;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          const h = ctx.ground.heightAt(f.x + Math.cos(a) * r * 1.1, f.z + Math.sin(a) * r * 1.1);
          low = Math.min(low, h > -900 ? h : f0.cy);
        }
        // (ashore it is sunk into the snow, and wears no water line)
        const ashore = low > f0.cy - 2.5;
        const base = ashore ? low - 0.9 : f0.cy;
        if (rnd() < 0.55) {
          // a stranded berg: tall broken ice on a slab
          const ice = clearIceAt(ctx, f.x, f.z, base);
          floeSlab(ice, new THREE.Matrix4().makeTranslation(f.x, base - (ashore ? 3.6 : 0.9), f.z), r * 1.15, 1.7, 11, rnd);
          shard(ice, new THREE.Matrix4().makeTranslation(f.x, base - 1.5, f.z), r * 0.66, r * 0.3, r * (1.2 + rnd()) + 2, 7, rnd, 0.28, 3);
          for (let i = 0; i < 2; i++) {
            const ang = rnd() * 6;
            shard(ice, new THREE.Matrix4().makeTranslation(f.x + Math.cos(ang) * r * 0.7, base - 1.2, f.z + Math.sin(ang) * r * 0.7), r * 0.34, r * 0.12, r * (0.5 + rnd() * 0.6) + 1.4, 5, rnd, 0.3);
          }
        } else {
          const rz = r * (0.7 + rnd() * 0.5);
          const hy = r * (0.7 + rnd() * 0.8);
          islet(ctx, rnd, f.x, base, f.z, r, rz, hy, s * 0.21, ashore);
          if (rnd() < 0.4) beacon(ctx, f.x - r * 0.14, base + hy * 1.18 + 1.0, f.z + rz * 0.02, rnd);
        }
        n++;
      }
      // shore lights further out: a station's lamps on the rise
      for (let s = a + 14; s < b; s += 78 + rnd() * 40) {
        const f0 = mainFrame(ctx, s, 0, 0);
        const f = mainFrame(ctx, s, side * (f0.halfWidth + 62 + rnd() * 60), 0);
        const g = ctx.ground.heightAt(f.x, f.z);
        // (never up on the crest of another reach's cliff, where it stood alone against the sky)
        if (g < f0.cy + 1 || g > f0.cy + 16 || !free(f.x, g + 2, f.z, 4, s)) continue;
        paintAt(ctx, 'steel', f.x, f.z).cylAt(f.x, g - 0.5, f.z, 0.22, 0.12, 6.4, 4, 'none');
        lantern({ frame: paintAt(ctx, 'steel', f.x, f.z), glow: ctx.kit.emissive(PAL.work, 3.4, f.x, f.z), lite: true }, f.x, g + 6.2, f.z, 0.72);
        n++;
      }
    }
  }
  for (const [s, side, off, span, h] of [[3205, 1, 46, 30, 19], [3668, 1, 52, 26, 16], [4455, -1, 50, 34, 22]] as const) {
    const f0 = mainFrame(ctx, s, 0, 0);
    const f = mainFrame(ctx, s, side * (f0.halfWidth + off), 0);
    if (!free(f.x, f0.cy + 4, f.z, 10, s)) continue;
    const g = ctx.ground.heightAt(f.x, f.z);
    iceArch(ctx, f.x, Math.max(f0.cy, Math.min(g, f0.cy + 8)), f.z, f.yaw + side * 0.5, span, h, s * 0.01);
    n++;
  }
  return n;
}

/** The ramps of the main loop that carry lit lips (their lines and lip lamps are the ramp visuals', gameplay/ramps.ts). */
function rampLips(ctx: BuildContext): number {
  return ctx.layout.ramps.filter((def) => def.branch === 0 && !def.catastrophe && def.kind !== 'reef').length;
}

export interface CascadeStats { streams: number; skerries: number; lips: number; skerrySites: SkerrySite[] }
let last: CascadeStats = { streams: 0, skerries: 0, lips: 0, skerrySites: [] };
export const cascadeStats = (): CascadeStats => last;

/**
 * Where the main loop's left wall folds past the hidden loop under the first switchback, its face is one flat pane of ice beside
 * one of bare rock with a hairline between them. A buttress of broken, bedded rock stands up out of the water against it,
 * short of the channel's edge and of the loop behind.
 */
function buttress(ctx: BuildContext): void {
  // distance, how far beyond the left edge, half length, half depth, summit over the water
  const knots = [[3735.5, 6.6, 4, 2.9, 11], [3741.5, 5.8, 5, 3, 20.5], [3748, 6.3, 4.4, 3.2, 15], [3753.8, 5.6, 3.4, 2.7, 8]] as const;
  for (const [s, out, rx, rz, high] of knots) {
    const c = mainFrame(ctx, s, 0, 0);
    const f = mainFrame(ctx, s, -(c.halfWidth + out), 0);
    const n = mainFrame(ctx, s + 4, -(c.halfWidth + out), 0);
    const yaw = Math.atan2(-(n.z - f.z), n.x - f.x);
    const rock = ctx.kit.terrain('rock', f.x, f.z);
    rock.waterY = c.cy;
    crag(rock, { x: f.x, z: f.z, y0: c.cy - 3, y1: c.cy + high, rx, rz, yaw, seed: Math.round(s * 7), layers: high > 12 ? 5 : 3 });
  }
}

export const buildFrostmawCascade: SceneryModule = (ctx) => {
  const owned = new Owned();
  const st = streams(ctx, ctx.rng('cascade:streams'), owned);
  // the islets of the bay start this far into their own draws, which keeps them clear of the shore and of the vault's doorway
  const rnd = ctx.rng('cascade');
  for (let i = 0; i < SKERRY_DRAWS; i++) rnd();
  const sk = skerries(ctx, rnd);
  buttress(ctx);
  farWater(ctx, ctx.rng('cascade:far'), sk);
  const li = rampLips(ctx);
  last = { streams: st, skerries: sk.length, lips: li, skerrySites: sk };
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });
};
