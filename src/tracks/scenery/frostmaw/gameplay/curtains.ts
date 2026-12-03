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
import { cluster, drape, lobe, pendant } from '../forms';
import { PAL, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { fallMaterial, foamPadMaterial } from '../materials';
import { wallPoint } from '../props';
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
  /** `rise` is how far the water under a point lies over the frame's own base: each edge of the strand ends on it. */
  add(F: LFrame, x: number, z: number, top: number, foot: number, w: number, strength: number, seed: number, flare = 0.35, rise?: Under): void {
    const rows = 6;
    const base = this.pos.length / 3;
    const p = new THREE.Vector3();
    for (let i = 0; i < rows; i++) {
      const t = i / (rows - 1);
      const width = w * (0.72 + flare * t * 1.6) * (0.9 + 0.2 * Math.sin(seed * 9 + t * 7));
      const sway = 0.22 * Math.sin(seed * 5 + t * 4.4) * t;
      for (const c of [0, 1]) {
        const lx = x + sway + (c - 0.5) * width; const lz = z + 0.55 * t * t;
        F.point(lx, 0, lz, p);
        const y = top + (foot + (rise ? rise(p.x, p.z) : 0) - top) * t;
        F.point(lx, y, lz, p);
        this.pos.push(p.x, p.y, p.z);
        this.uv.push(c, top - y);
        this.fall.push(strength, seed);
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
      return H + 4.2 + (1 - mid(u)) * 3.4 + knot * 5.2 - out(u) * 2.6;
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

function meltFall(ctx: BuildContext, def: CurtainDef, i: number, owned: Owned, mat: THREE.Material, pads: PadBatch): void {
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
  if (arched) iceArch(ctx, out, F, uL, uR, shape, laneL, laneR, fr.y, rnd, i * 3.7);

  // the water comes over in a few separate falls of very different weight, each a broad body with thin runs beside it, and the
  // open air between them shows the route
  const strands = new StrandBatch();
  const p = new THREE.Vector3();
  const falls = Math.max(2, Math.round(W / 11));
  for (let k = 0; k < falls; k++) {
    const u = -W / 2 + ((k + 0.5) / falls) * W + (rnd() - 0.5) * (W / falls) * 0.4;
    const middle = Math.abs(u) < W * 0.2;
    const core = middle ? 1.1 + rnd() * 1.1 : 2.4 + rnd() * 3.2;
    const z = -0.2 - rnd() * 0.8;
    strands.add(F, u, z, lipAt(u) - rnd() * 0.3, -0.12, core, middle ? 0.58 : 0.86, rnd() * 7, 0.45, rise);
    strands.add(F, u + (rnd() - 0.5) * core * 0.6, z + 0.55, lipAt(u) - 0.3 - rnd(), -0.12, core * 0.5, middle ? 0.46 : 0.72, rnd() * 7, 0.65, rise);
    const runs = 1 + Math.floor(rnd() * 3);
    for (let r = 0; r < runs; r++) {
      const uu = u + (rnd() < 0.5 ? -1 : 1) * (core * 0.42 + 0.15 + rnd() * rnd() * 1.4);
      strands.add(F, uu, z + (rnd() - 0.5) * 1.2, lipAt(uu) - rnd() * 0.6, -0.12, 0.42 + rnd() * rnd() * 1.0, 0.46 + rnd() * 0.36, rnd() * 7, 0.2 + rnd() * 0.45, rise);
    }
    F.point(u, 0, z + 0.8, p);
    pads.lay(under, 0.14 + (k % 4) * 0.012, p.x, p.z, core * 1.1 + 2.2, 2.6 + rnd() * 2, fr.yaw);
    F.point(u + (rnd() - 0.5) * 2, 0, z + 1.9, p);
    pads.lay(under, 0.17 + (k % 3) * 0.013, p.x, p.z, core * 0.6 + 1.2, 1.5 + rnd(), fr.yaw);
    // spray standing up where it strikes
    const mist = ctx.fx.mist({ radius: Math.max(2.2, core * 0.9 + 0.8), height: 3.2 + core * 0.5, density: middle ? 0.2 : 0.32, tint: '#e8f8ff', nearFade: 16 });
    F.point(u, 0, z + 1.0, mist.position);
    mist.position.y += rise(mist.position.x, mist.position.z);
    mist.name = `curtain:${i}:mist${k}`;
    owned.add(ctx.root, mist);
  }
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
  ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: Math.max(6, W * 0.32), height: 4.5, density: 0.2 });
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
  const foam = owned.own(foamPadMaterial(ctx.fx.time));
  const pads = new PadBatch();
  defs.forEach((def, i) => {
    if (def.style === 'veil' && def.branch === 0) icicleVeil(ctx, def, i);
    else meltFall(ctx, def, i, owned, water, pads);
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
