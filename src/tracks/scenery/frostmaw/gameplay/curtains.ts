/**
 * FROSTMAW FJORD curtains (layout.curtains, drawn here instead of the shared concrete weirs). Same places and sizes, new bodies:
 *
 *  - the meltwater falls (the gorge drip, the cascade fall, the fall over the Meltwater Veil's door): water spilling from a thick
 *    knotted arch of ice that springs out of both walls, in a few separate falls of very different weight with open air between
 *    them, icicles in clumps under the arch, foam and standing spray where they strike, a lamp at each jamb.
 *  - the cavern's two icicle veils: a few thick fused drapes and columns of ice, no two alike, grown out of a ragged brow of rock
 *    and ice under the vault; the heaviest stand in the water against the walls, and over the lane they stay well above the boats.
 *
 * The strands thin out near the camera (materials.fallMaterial), so driving through one never hides the route behind a sheet.
 * Foam is one soft mesh; nothing here pulses.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../../core/math';
import { createTrackSample, type CurtainDef } from '../../../../core/types';
import { LFrame } from '../../dynamic/propGeo';
import { fbm3 } from '../../kit/noise';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { CRAG_REACH, cluster, crag, drape, lobe, pendant } from '../forms';
import { PAL, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { billowMaterial, fallMaterial, poolFoamMaterial } from '../materials';
import { wallPoint } from '../props';
import { sharedOf } from '../secrets/kit';
import { boulder, icicleAt } from '../shapes';
import { KitOut, type Out } from './out';

/** Height of a surface under world (x, z). */
export type Under = (x: number, z: number) => number;

/**
 * The water under (x, z) beside distance `s` of `branch`, banked and falling as the channel lies there. Whatever lies on the water
 * takes its height from here: laid at the centre line's height on a banked reach, foam and the feet of the falls hung metres in
 * the air on the low side and drowned on the high side.
 */
export function waterAt(ctx: BuildContext, branch: number, s: number): Under {
  const q = createTrackSample();
  return (x, z) => {
    ctx.spline.sampleAt(branch, s, 0, q);
    // (twice: round a corner the first step along the tangent lands short of the point's own station)
    for (let i = 0; i < 2; i++) ctx.spline.sampleAt(branch, q.s + (x - q.cx) * q.tx + (z - q.cz) * q.tz, 0, q);
    const u = clamp((x - q.cx) * q.rx + (z - q.cz) * q.rz, -q.halfWidth, q.halfWidth);
    return ctx.spline.sampleAt(branch, q.s, u, q).y;
  };
}

/** Falling strands of one curtain: uv.x across, uv.y metres under the lip; aFall = (strength, seed). */
export class StrandBatch {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly fall: number[] = [];
  private readonly idx: number[] = [];
  /**
   * `rise` is how far the water under a point lies over the frame's own base: each edge of the strand ends on it. `throwOut` is
   * how far forward of the lip it lands (it leaves as a spout), `drift` how far sideways it has strayed by then.
   */
  add(F: LFrame, x: number, z: number, top: number, foot: number, w: number, strength: number, seed: number, flare = 0.35, rise?: Under, throwOut = 0.55, drift = 0): void {
    const rows = 9;
    const base = this.pos.length / 3;
    const p = new THREE.Vector3();
    for (let i = 0; i < rows; i++) {
      const t = i / (rows - 1);
      const width = w * (0.72 + flare * t * 1.6) * (0.9 + 0.2 * Math.sin(seed * 9 + t * 7));
      const sway = 0.22 * Math.sin(seed * 5 + t * 4.4) * t;
      for (const c of [0, 1]) {
        const lx = x + sway + drift * t * t + (c - 0.5) * width; const lz = z + throwOut * Math.sqrt(t);
        F.point(lx, 0, lz, p);
        const y = top + (foot + (rise ? rise(p.x, p.z) : 0) - top) * t;
        F.point(lx, y, lz, p);
        this.pos.push(p.x, p.y, p.z);
        this.uv.push(c, top - y);
        // it breaks up into the spray at its foot: a strand that ended full strength showed a ruled edge along the water
        this.fall.push(i === rows - 1 ? 0 : strength, seed);
      }
    }
    for (let i = 0; i + 1 < rows; i++) {
      const a = base + i * 2;
      this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  /** A strip through world points from its lip down, `sx, sz` the half-width vector at each. */
  path(points: ReadonlyArray<{ x: number; y: number; z: number; sx: number; sz: number }>, strength: number, seed: number): void {
    const base = this.pos.length / 3;
    let along = 0;
    points.forEach((p, i) => {
      if (i > 0) { const q = points[i - 1]!; along += Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z); }
      this.pos.push(p.x - p.sx, p.y, p.z - p.sz, p.x + p.sx, p.y, p.z + p.sz);
      this.uv.push(0, along + 0.35, 1, along + 0.35);
      this.fall.push(strength, seed, strength, seed);
    });
    for (let i = 0; i + 1 < points.length; i++) { const a = base + i * 2; this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aFall', new THREE.Float32BufferAttribute(this.fall, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Soft round foam patches lying on the water (uv from -1 to 1 across each). */
export class PadBatch {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];
  add(x: number, y: number, z: number, rx: number, rz: number, yaw: number): void {
    this.lay(() => y, 0, x, z, rx, rz, yaw);
  }
  /** A patch lying `lift` over the surface `under` gives beneath each of its corners, so a wide one takes a bank as it is. */
  lay(under: Under, lift: number, x: number, z: number, rx: number, rz: number, yaw: number): void {
    const base = this.pos.length / 3;
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const px = x + c * u * rx + s * v * rz; const pz = z - s * u * rx + c * v * rz;
      this.pos.push(px, under(px, pz) + lift, pz);
      this.uv.push(u, v);
    }
    this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  get empty(): boolean { return this.idx.length === 0; }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Soft puffs of spray, many in one mesh (materials.billowMaterial): rounded, smooth-normalled, each squashed to its own shape. */
export class BillowBatch {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly over: number[] = [];
  /** `water` is the height of the surface under the puff (it thins out into it); leave it out for a puff up on a wall. */
  add(x: number, y: number, z: number, rx: number, ry: number, rz: number, yaw: number, water = -1000): void {
    const ball = BillowBatch.unit();
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    for (let i = 0; i < ball.length; i += 3) {
      const ux = ball[i]!; const uy = ball[i + 1]!; const uz = ball[i + 2]!;
      // lumpy, so that a puff by itself never shows as a ball
      const lump = 0.72 + fbm3(ux * 1.9 + x, uy * 1.9 + y, uz * 1.9 + z, 2) * 0.62;
      const lx = ux * rx * lump; const lz = uz * rz * lump;
      this.pos.push(x + c * lx + s * lz, y + uy * ry * lump, z - s * lx + c * lz);
      this.over.push(Math.min(100, y + uy * ry * lump - water));
      const nx = ux / rx; const ny = uy / ry; const nz = uz / rz;
      const l = Math.hypot(nx, ny, nz) || 1;
      this.nor.push((c * nx + s * nz) / l, ny / l, (-s * nx + c * nz) / l);
    }
  }
  private static cache: Float32Array | null = null;
  private static unit(): Float32Array {
    if (BillowBatch.cache) return BillowBatch.cache;
    const ball = new THREE.IcosahedronGeometry(1, 2);
    BillowBatch.cache = Float32Array.from(ball.getAttribute('position').array as ArrayLike<number>);
    ball.dispose();
    return BillowBatch.cache;
  }
  get empty(): boolean { return this.pos.length === 0; }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aOver', new THREE.Float32BufferAttribute(this.over, 1));
    g.computeBoundingSphere();
    return g;
  }
}

function edgeLamp(ctx: BuildContext, out: Out, x: number, y: number, z: number, rnd: () => number): void {
  lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.4) }, x, y, z, 0.34);
  ctx.lights.add({ x, y, z, color: PAL.lantern, intensity: 200, distance: 26, pulse: slowPulse(0.08, rnd() * 6.28), volumetric: 0.2 });
}

/** The shape of the arch over a fall: height of its underside above the water at u (curtain frame). */
interface ArchShape { under(u: number): number; top(u: number): number }

/**
 * Where the arch runs: `uL`..`uR` in the curtain's frame, the lane between `laneL` and `laneR`. Over the lane its underside never
 * comes below the fall's height less a metre and a half; beyond the lane it comes down into the water inside the walls.
 */
function archShape(uL: number, uR: number, laneL: number, laneR: number, H: number, salt: number, low: (u: number) => number): ArchShape {
  const out = (u: number): number => Math.max(0, Math.min(1, Math.max((laneL - u) / Math.max(1, laneL - uL), (u - laneR) / Math.max(1, uR - laneR))));
  const mid = (u: number): number => Math.max(0, 1 - Math.abs(u - (laneL + laneR) / 2) / ((laneR - laneL) / 2));
  return {
    under(u) {
      const knot = fbm3(u * 0.19 + salt, 3.3, salt * 0.7, 3) - 0.5;
      const spring = H - 1.5 + Math.sqrt(mid(u)) * 1.5 + Math.max(-0.1, knot * 2.6);
      // (its legs come down into the water as it lies there: on the low side of a bank that is well under the curtain's base)
      return spring + (-3 + Math.min(0, low(u)) - spring) * Math.pow(out(u), 1.7);
    },
    top(u) {
      const knot = fbm3(u * 0.13 + salt * 2, 8.1, 0.4, 3) - 0.5;
      return H + 6.2 + (1 - mid(u)) * 4.4 + knot * 6.6 - out(u) * 2.6;
    },
  };
}

/** A thick knotted arch of ice across the fall, springing out of both walls, snow lying on it and icicles in clumps under it. */
function iceArch(ctx: BuildContext, out: Out, F: LFrame & { yaw: number }, uL: number, uR: number, shape: ArchShape, laneL: number, laneR: number, waterY: number, rnd: () => number, salt: number): void {
  const n = Math.max(14, Math.ceil((uR - uL) / 1.7));
  const cols = 9;
  const body = new Float32Array((n + 1) * cols * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const u = uL + ((uR - uL) * i) / n;
    const y0 = shape.under(u); const y1 = Math.max(y0 + 2.4, shape.top(u));
    const k = fbm3(u * 0.31 + salt, 1.7, salt * 0.3, 3) - 0.5;
    const k2 = fbm3(u * 0.77, salt, 4.2, 2) - 0.5;
    const section: Array<[number, number]> = [
      [-5.6, y0 + 1.8], [-2.6 + k2 * 2, y0 - 0.1 - Math.abs(k2) * 0.5], [0.2 + k * 2.4, y0 + 0.4], [1.5 + k2 * 3.2, y0 + (y1 - y0) * 0.46 + k],
      [0.4 + k * 3, y1 - 0.7 + k2], [-2.3, y1 + 0.5 + k2 * 1.6], [-5.4 + k, y1 - 0.2], [-7.2, (y0 + y1) / 2 + k2], [-5.6, y0 + 1.8],
    ];
    section.forEach(([z, y], c) => {
      F.point(u, y, z, p);
      body.set([p.x, p.y, p.z], (i * cols + c) * 3);
    });
  }
  const ice = out.terrain('yachtWhite', waterY);
  ice.grid(n + 1, cols, body, { flip: true });
  // the ends, deep in the walls
  for (const i of [0, n]) {
    const tris = new Float32Array(2 * cols * 3);
    let cx = 0; let cy = 0; let cz = 0;
    for (let c = 0; c < cols - 1; c++) { cx += body[(i * cols + c) * 3]! / (cols - 1); cy += body[(i * cols + c) * 3 + 1]! / (cols - 1); cz += body[(i * cols + c) * 3 + 2]! / (cols - 1); }
    for (let c = 0; c < cols; c++) { tris.set(body.subarray((i * cols + c) * 3, (i * cols + c) * 3 + 3), c * 3); tris.set([cx, cy, cz], (cols + c) * 3); }
    ice.grid(2, cols, tris, { flip: i !== 0 });
  }
  // knuckles of blue ice bulging from its face, snow heaped along its back, icicles crowding in clumps under the front
  const clear = ctx.kit.custom(shared(ctx).ice, F.base.elements[12]!, F.base.elements[14]!, false);
  const snow = out.terrain('plaster', -1000);
  for (let u = laneL - 1 + rnd() * 3; u < laneR + 1; u += 3.2 + rnd() * 5) {
    const y0 = shape.under(u); const y1 = Math.max(y0 + 2.4, shape.top(u));
    F.point(u, y0 + (y1 - y0) * (0.3 + rnd() * 0.35), -0.15 + rnd() * 0.5, p);
    boulder(clear, new THREE.Matrix4().compose(p.clone(), new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 0.4 - 0.2, F.yaw + rnd() * 0.5 - 0.25, rnd() - 0.5)), new THREE.Vector3(1.2 + rnd() * 1.8, 0.7 + rnd() * 0.9, 0.7 + rnd() * 0.5)), salt * 31 + u, 0.4);
    F.point(u + 1.5, y1 + 0.15, -2.6 - rnd() * 1.4, p);
    boulder(snow, new THREE.Matrix4().compose(p.clone(), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * 6, 0)), new THREE.Vector3(2 + rnd() * 1.6, 0.7 + rnd() * 0.6, 1.8 + rnd())), salt * 17 + u, 0.3);
  }
  for (let u = laneL + 0.8 + rnd() * 2; u < laneR - 0.8; u += 1.8 + rnd() * rnd() * 7) {
    const clump = 2 + Math.floor(rnd() * 5);
    const big = 0.8 + rnd() * rnd() * 3.2;
    for (let c = 0; c < clump; c++) {
      const uu = u + (rnd() - 0.5) * 1.9;
      const len = Math.max(0.4, big * (c === 0 ? 1 : 0.25 + rnd() * 0.6));
      F.point(uu, shape.under(uu) + 0.35, 0.3 - rnd() * 2.4, p);
      icicleAt(clear, p.x, p.y, p.z, 0.11 + len * 0.1, len + 0.3, 4);
    }
  }
}

/**
 * What the arch grows out of: on each bank a thick buttress of fractured ice standing out of the water under its leg, a mass of
 * dark rock behind that rising past its back, and broken seracs along its top near the ends, so it is a rooted, heavy thing and
 * not a flat bridge. Nothing of it comes over the channel.
 */
function archRoots(ctx: BuildContext, def: CurtainDef, F: LFrame & { yaw: number }, uL: number, uR: number, shape: ArchShape, laneL: number, laneR: number, riseAt: (u: number, a: number) => number, waterY: number, rnd: () => number, salt: number): void {
  const clear = sharedOf(ctx).clear;
  const p = new THREE.Vector3();
  for (const [edge, way, end] of [[laneL, -1, uL], [laneR, 1, uR]] as const) {
    const stand = (kind: 'yachtWhite' | 'rock', rx: number, rz: number, gap: number, high: number, z: number, seed: number): void => {
      const u = edge + way * (rx * CRAG_REACH + gap);
      if ((u - end) * way > 3.5) return;
      F.point(u, 0, z, p);
      const low = waterY + riseAt(u, z);
      const top = waterY + high;
      if (clear.blockedColumn(p.x, p.z, low - 3, top, Math.max(rx, rz) * CRAG_REACH, 0, def.s)) return;
      const g = ctx.kit.terrain(kind, p.x, p.z);
      g.waterY = low;
      crag(g, { x: p.x, z: p.z, y0: low - 3, y1: top, rx, rz, yaw: F.yaw, seed, layers: 4, sides: 9 });
    };
    const near = edge + way * 4;
    stand('yachtWhite', 2.2 + rnd() * 0.9, 3.4 + rnd(), 0.15, shape.under(near) + 3.4 + rnd() * 1.6, -2.1 - rnd(), (salt * 53 + way * 7 + 100) | 0);
    stand('rock', 2.8 + rnd() * 1.4, 4.2 + rnd(), 4.2, shape.top(edge + way * 8) + 1 + rnd() * 3, -3.4 - rnd(), (salt * 97 + way * 13 + 300) | 0);
    stand('yachtWhite', 1.2 + rnd() * 0.5, 1.5 + rnd() * 0.6, 0.1, 3 + rnd() * 3.5, 1.8 + rnd(), (salt * 31 + way * 17 + 500) | 0);
    // seracs heaved up along the top near the ends, of no one height
    for (let k = 0; k < 4; k++) {
      const u = edge + way * (-2.5 + k * 2.6 + rnd() * 1.4);
      if ((u - end) * way > 1) continue;
      F.point(u, 0, -1.6 - rnd() * 3, p);
      const g = ctx.kit.terrain(rnd() < 0.25 ? 'rock' : 'yachtWhite', p.x, p.z);
      g.waterY = waterY;
      const y0 = waterY + shape.top(u) - 2;
      crag(g, { x: p.x, z: p.z, y0, y1: y0 + 3 + rnd() * rnd() * 6, rx: 1 + rnd() * 1.3, rz: 1 + rnd() * 1.2, yaw: F.yaw + rnd(), seed: (salt * 11 + k * 29 + way * 41 + 700) | 0, layers: 3, sides: 7 });
    }
  }
}

function meltFall(ctx: BuildContext, def: CurtainDef, i: number, owned: Owned, mat: THREE.Material, pads: PadBatch, billows: BillowBatch): void {
  const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
  const F = Object.assign(new LFrame(fr.x, fr.y, fr.z, fr.yaw), { yaw: fr.yaw });
  const W = def.width;
  const H = def.height;
  const rnd = ctx.rng(`curtain:${i}`);
  const out = new KitOut(ctx, fr.x, fr.z);
  // run the arch into whatever stands beside the channel at its height (the veil's own fall lies in its doorway arch)
  const reach = (side: 1 | -1): number => {
    if (def.branch !== 0) return W / 2 + 3.4;
    const hit = wallPoint(ctx, def.s, side, H + 1);
    return hit ? Math.min(W / 2 + 26, fr.halfWidth + hit.d + 4 - side * def.u) : Math.max(W / 2 + 6, fr.halfWidth + 7 - side * def.u);
  };
  const uL = -reach(-1);
  const uR = reach(1);
  // the veil's own fall pours from the underside of its doorway arch (secrets/veil.ts), so it has no arch of its own
  const arched = def.branch === 0;
  const laneL = -fr.halfWidth - def.u - 0.6; const laneR = fr.halfWidth - def.u + 0.6;
  // the water under the fall is banked where the channel is: `rise` is its height over the base this curtain stands on
  const under = waterAt(ctx, def.branch, def.s);
  const base = under(fr.x, fr.z);
  const rise: Under = (x, z) => under(x, z) - base;
  const probe = new THREE.Vector3();
  const riseAt = (u: number, a: number): number => { F.point(u, 0, a, probe); return rise(probe.x, probe.z); };
  const shape = archShape(uL, uR, laneL, laneR, H, i * 3.7, (u) => riseAt(u, 0));
  const lipAt = (u: number): number => (arched ? shape.under(u) + 0.55 : H + 2.4);
  if (arched) {
    iceArch(ctx, out, F, uL, uR, shape, laneL, laneR, fr.y, rnd, i * 3.7);
    archRoots(ctx, def, F, uL, uR, shape, laneL, laneR, riseAt, fr.y, ctx.rng(`curtain:${i}:roots`), i * 3.7);
  }

  // the water comes over in two or three falls of very different weight at uneven places, with open air between them that
  // shows the route; each leaves the lip as a spout, is thrown forward as it drops and tears apart on the way
  const strands = new StrandBatch();
  const p = new THREE.Vector3();
  // one great fall to one side, a middling one to the other and (where there is room) a thin one off centre between them
  const heavy = rnd() < 0.5 ? -1 : 1;
  // (narrow, and well out to the sides: the lane's middle stays open to look through)
  const falls: ReadonlyArray<readonly [at: number, wide: number]> = W < 24
    ? [[0.31 * heavy, 4.4], [-0.34 * heavy, 1.7]]
    : [[0.38 * heavy, 7.0], [-0.41 * heavy, 3.0], [-0.12 * heavy, 0.9]];
  falls.forEach(([at, wide], k) => {
    const u = at * W + (rnd() - 0.5) * W * 0.07;
    const middle = Math.abs(u) < W * 0.2;
    const core = Math.min(wide * (0.88 + rnd() * 0.24), middle ? 1.6 : 8);
    const strength = middle ? 0.5 : 0.88;
    const z = -0.9 - rnd() * 0.6;
    const lip = lipAt(u) - rnd() * 0.3;
    // a great fall is several bodies side by side, each leaving the lip at its own height and thrown its own way
    const bodies = core > 6 ? 3 : 1;
    for (let b = 0; b < bodies; b++) {
      const uu = u + (b - (bodies - 1) / 2) * core * 0.27 + (rnd() - 0.5) * 0.7;
      strands.add(F, uu, z + (rnd() - 0.5) * 0.6, b === 0 && bodies === 1 ? lip : lipAt(uu) - rnd() * 0.5, -0.12, core * (bodies === 1 ? 0.62 : 0.27),
        strength, rnd() * 7, 0.5 + rnd() * 0.4, rise, 1.9 + rnd() * 1.4, (rnd() - 0.5) * 1.4);
    }
    const splits = 2 + Math.floor(rnd() * 2);
    for (let r = 0; r < splits; r++) {
      const side = r % 2 === 0 ? -1 : 1;
      const uu = u + side * core * (0.18 + rnd() * 0.32);
      strands.add(F, uu, z + (rnd() - 0.5) * 0.8, lipAt(uu) - rnd() * 0.5, -0.12, core * (0.16 + rnd() * 0.22), strength * (0.55 + rnd() * 0.35), rnd() * 7,
        0.4 + rnd() * 0.7, rise, 1.2 + rnd() * 2, side * (0.4 + rnd() * 1.5));
    }
    // a faint wide veil of blown water hanging about it
    strands.add(F, u, z - 0.15, lip - 0.9, -0.1, core * 0.8 + 0.7, middle ? 0.08 : 0.18, rnd() * 7, 0.9, rise, 1.8);
    // churned water where it strikes, broken into scraps of no one size drawn off downstream (one round patch to a fall read
    // as a flat white pad under it), and soft spray rolling up out of it in puffs of no one size
    F.point(u, 0, z + 2.6, p);
    pads.lay(under, 0.14 + (k % 4) * 0.012, p.x, p.z, core * 0.66 + 1.3, 2.1 + rnd() * 1.1, fr.yaw + (rnd() - 0.5) * 0.6);
    const scraps = 3 + Math.floor(core * 0.55);
    for (let n = 0; n < scraps; n++) {
      const far = rnd() * rnd();
      F.point(u + (rnd() - 0.5) * (core + 3.5 + far * 4), 0, z + 2.8 + far * 9 + rnd() * 1.5, p);
      pads.lay(under, 0.1 + (n % 5) * 0.009, p.x, p.z, 0.7 + rnd() * 1.2, 1.1 + rnd() * 2.2 * (0.4 + far), fr.yaw + (rnd() - 0.5) * 1.1);
    }
    const puffs = 4 + Math.floor(core * 0.5);
    for (let n = 0; n < puffs; n++) {
      F.point(u + (rnd() - 0.5) * (core + 2.4), 0, z + 2.0 + (rnd() - 0.35) * 2.6, p);
      const big = (middle ? 0.6 : 0.92) * (0.7 + rnd() * rnd() * 1.3 + core * 0.13);
      const tall = big * (0.36 + rnd() * 0.44);
      billows.add(p.x, p.y + rise(p.x, p.z) + tall * (0.1 + rnd() * 0.45), p.z, big * (1.2 + rnd() * 0.7), tall, big, rnd() * 6, p.y + rise(p.x, p.z));
    }
    const mist = ctx.fx.mist({ radius: Math.max(2.2, core * 0.6 + 0.8), height: 2.4 + core * 0.35, density: middle ? 0.06 : 0.1, tint: '#e8f8ff', nearFade: 22 });
    F.point(u, 0, z + 2.4, mist.position);
    mist.position.y += rise(mist.position.x, mist.position.z);
    mist.name = `curtain:${i}:mist${k}`;
    owned.add(ctx.root, mist);
  });
  const mesh = new THREE.Mesh(strands.build(), mat);
  mesh.name = `curtain:${i}`;
  mesh.renderOrder = 5;
  mesh.userData.nonSolid = true;
  owned.add(ctx.root, mesh);
  owned.own(mesh.geometry);

  // a lamp at each jamb
  for (const side of [-1, 1] as const) {
    const lu = side * Math.min(W / 2 + 0.5, fr.halfWidth - 0.7);
    const lift = riseAt(lu, 1.4);
    F.point(lu, 2.4 + lift, 1.4, p);
    edgeLamp(ctx, out, p.x, p.y, p.z, rnd);
    F.point(lu, 6.4 + lift, 1.1, p);
    edgeLamp(ctx, out, p.x, p.y, p.z, rnd);
    F.point(lu, -1 + lift, 1.4, p);
    out.paint('steel').cylAt(p.x, p.y, p.z, 0.16, 0.1, 7.4, 5, 'none');
  }
  ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: Math.max(6, W * 0.32), height: 4, density: 0.12 });
  ctx.waterfalls.push({ x: fr.x, y: fr.y + H / 2, z: fr.z, radius: Math.min(90, 2.5 * H), kind: 'waterfall' });
}

/** One drape of a cavern veil: [middle as a share of the half width, width, lowest reach over the water, girth, stagger]. */
type VeilDrape = readonly [number, number, number, number, number];
const VEIL_IN: readonly VeilDrape[] = [[-0.64, 9.2, 5.2, 1.5, 2.6], [-0.31, 2.2, 7.3, 1.55, 0.5], [0.11, 11.5, 8.8, 1.15, 3.0], [0.57, 4.2, 6.5, 1.4, 1.2]];
const VEIL_OUT: readonly VeilDrape[] = [[0.68, 7.4, 5.2, 1.55, 2.2], [0.36, 2.8, 7.2, 1.7, 0.7], [-0.15, 8.6, 8.8, 1.1, 2.6], [-0.52, 3.2, 6.7, 1.65, 1.0], [-0.8, 3.6, 5.0, 1.1, 1.4]];

/**
 * A cavern mouth veil: a few thick fused drapes and columns of ice, no two alike in width or length, grown out of a ragged brow
 * of rock and ice that hangs from the vault. The heaviest stand in the water against the walls; over the lane they stay high.
 */
function icicleVeil(ctx: BuildContext, def: CurtainDef, i: number): void {
  const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
  const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
  const rnd = ctx.rng(`curtain:${i}`);
  const out = new KitOut(ctx, fr.x, fr.z);
  const tun = ctx.terrain.tunnels.find((t) => t.def.branch === def.branch && def.s >= t.def.s0 && def.s <= t.def.s1);
  const hw = tun ? tun.halfWidthAt(def.s) : fr.halfWidth;
  const roof = (u: number): number => (tun ? tun.roofHeightAt(def.s, Math.max(-hw + 0.6, Math.min(hw - 0.6, u))) : Math.min(def.height, 13));
  const share = (u: number): number => Math.abs(u) / hw;
  // the lowest the brow itself comes over u
  const headroom = (u: number): number => (share(u) < 0.7 ? 9.1 : share(u) < 0.86 ? 6.6 : 4.8);
  const mats = shared(ctx);
  const ice = ctx.kit.customTerrain(mats.drape, fr.x, fr.z);
  ice.waterY = fr.y;
  const entry = !tun || def.s < (tun.def.s0 + tun.def.s1) / 2;
  const p = new THREE.Vector3();
  // the brow: pendants of rock and ice hanging out of the vault into each other, big toward the walls, never a band
  for (let u = -hw + 1.2 + rnd(); u < hw - 0.8; u += 2.1 + rnd() * 2.7) {
    const wall = Math.pow(share(u), 3);
    const deep = 1.1 + rnd() * rnd() * 2.6 + wall * 2.4;
    const top = roof(u) + 1.1;
    const low = Math.max(top - 1.1 - deep, headroom(u) + 0.2);
    F.point(u, 0, (rnd() - 0.5) * 3.4, p);
    const stony = rnd() < 0.42;
    const g = stony ? ctx.kit.terrain('yachtWhite', p.x, p.z) : ice;
    g.waterY = fr.y;
    pendant(g, {
      x: p.x, z: p.z, top: fr.y + top + 1, bottom: fr.y + low, rx: 1.6 + rnd() * 2.1, rz: 1.4 + rnd() * 1.7, yaw: fr.yaw + (rnd() - 0.5) * 0.9,
      seed: (i * 131 + u * 97) | 0,
    });
  }
  // the drapes
  (entry ? VEIL_IN : VEIL_OUT).forEach(([at, width, low, girth, depth], k) => {
    const u0 = at * hw;
    F.point(u0, 0, (rnd() - 0.5) * 1.6, p);
    drape(ice, {
      x: p.x, z: p.z, ax: fr.rx, az: fr.rz, width, low: fr.y + low, radius: girth, depth, seed: i * 977 + k * 53 + 7, waterY: fr.y,
      top: (t) => fr.y + roof(u0 + t) - 0.35,
    });
  });
  // against the walls the ice has reached the water: a few fused columns, one side much the heavier
  for (const side of [-1, 1] as const) {
    const heavy = (side < 0) === entry;
    const stack: ReadonlyArray<readonly [number, number, number]> = heavy
      ? [[-2.8, 1.75, 0.1], [0.5, 1.25, 0], [3.1, 0.8, 0.2], [-6.0, 1.1, 0.3]]
      : [[-1.1, 1.35, 0.15], [2.0, 0.75, 0]];
    for (const [z, r, back] of stack) {
      F.point(side * (hw + 0.15 + r * 0.55 + back), 0, z + (rnd() - 0.5) * 0.7, p);
      lobe(ice, {
        x: p.x, z: p.z, top: fr.y + roof(side * (hw - 0.9)) + 1.2, bottom: fr.y - 0.9, r, seed: i * 41 + side * 9 + z * 3.1, waterY: fr.y,
        rows: 11, seg: 8, foot: true, yaw: fr.yaw, squash: 1.35, leanX: -fr.rx * side * 0.2, leanZ: -fr.rz * side * 0.2,
      });
    }
    F.point(side * (hw - 0.86 * (heavy ? 3.6 : 2.6)), 0, -0.6, p);
    drape(ice, {
      x: p.x, z: p.z, ax: fr.rx, az: fr.rz, width: heavy ? 4.6 : 3.0, low: fr.y + 4.6, radius: 1.05, depth: 1.8, seed: i * 389 + side * 17, waterY: fr.y,
      top: (t) => fr.y + roof(side * (hw - 2.4) + t) - 0.3,
    });
  }
  // icicles in uneven bunches between the drapes
  for (let u = -hw * 0.82 + rnd() * 4; u < hw * 0.82; u += 4.5 + rnd() * 6.5) {
    F.point(u, Math.min(roof(u) - 0.5, headroom(u) + 2.2 + rnd()), (rnd() - 0.5) * 3, p);
    cluster(ice, p.x, p.y, p.z, fr.rx, fr.rz, 3 + Math.floor(rnd() * 6), 1.2 + rnd() * 1.8, 0.9 + rnd() * rnd() * 3.4, fr.y + headroom(u) - 1.2, rnd);
  }
  for (const side of [-1, 1] as const) {
    F.point(side * (hw - 2.2), 2.6, 4.8, p);
    edgeLamp(ctx, out, p.x, p.y, p.z, rnd);
    // light from behind, so the thick ice glows through
    F.point(side * hw * 0.55, 6.4, -4.5, p);
    ctx.lights.add({ x: p.x, y: p.y, z: p.z, color: side < 0 ? PAL.iceGlow : PAL.auroraTeal, intensity: 260, distance: 30, pulse: slowPulse(0.07, rnd() * 6.28), volumetric: 0.1 });
  }
  ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: hw * 0.4, height: 3.5, density: 0.12 });
  ctx.waterfalls.push({ x: fr.x, y: fr.y + 6, z: fr.z, radius: 40, kind: 'waterfall' });
}

export const buildFrostCurtains: SceneryModule = (ctx) => {
  const defs = ctx.layout.curtains;
  if (defs.length === 0) return;
  const owned = new Owned();
  const water = owned.own(fallMaterial(ctx.fx.time));
  const foam = owned.own(poolFoamMaterial(ctx.fx.time, 'frostmaw:foamPad'));
  const spray = owned.own(billowMaterial(ctx.fx.time));
  const pads = new PadBatch();
  defs.forEach((def, i) => {
    if (def.style === 'veil' && def.branch === 0) { icicleVeil(ctx, def, i); return; }
    const billows = new BillowBatch();
    meltFall(ctx, def, i, owned, water, pads, billows);
    if (billows.empty) return;
    const mesh = new THREE.Mesh(billows.build(), spray);
    mesh.name = `curtain:${i}:spray`;
    mesh.renderOrder = 6;
    mesh.userData.nonSolid = true;
    owned.add(ctx.root, mesh);
    owned.own(mesh.geometry);
  });
  if (!pads.empty) {
    const mesh = new THREE.Mesh(pads.build(), foam);
    mesh.name = 'curtain-foam';
    mesh.renderOrder = 2;
    mesh.userData.nonSolid = true;
    owned.add(ctx.root, mesh);
    owned.own(mesh.geometry);
  }
  const part: DynamicPart = { update() { /* the water runs on the shared clock */ }, dispose() { owned.dispose(); } };
  ctx.addDynamic(part);
};
