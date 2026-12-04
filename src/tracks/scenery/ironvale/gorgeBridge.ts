/**
 * THE RAIL BRIDGE CATASTROPHE (spec sector 3). A massive rusted freight suspension bridge spans the canyon at s = 2780:
 * two riveted lattice pylons on concrete feet, main cables with hangers, a 6-section deck truss carrying derelict freight
 * cars, anchorage houses and rail portals in the walls, orange emergency flares and warning lamps.
 *
 *  phase 0 (and no world): intact; welding arcs and popping rivets shower sparks off the weakened LEFT pylon.
 *  phase 1 (collapsing): over `impactAt - triggeredAt` the deck shears off its hangers (they whip), its sections tumble
 *                        and fall into the river, the left pylon top topples against the wall, the cables snap and lash.
 *  phase 2 (impacted):   a 35 m foaming water column, foam ring, spray and mist play for ~8 s; afterwards the deck lies
 *                        half submerged across the canyon (left sections on the bank, one standing on edge inside the
 *                        wreck obstacle, the rest sunk), flames on the cars, trailing cables, a pylon stump.
 *
 * Everything animated is ONE BatchedMesh per material (the deck sections, cars and the falling pylon top are instances
 * with their own matrices), one instanced hanger mesh, one dynamic cable tube set, two flame batches and a few sprite
 * fields. Bridge-local frame: see gorgeBridgeSpec.ts (origin on the water at the bridge centre, +X right, -Z forward).
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, MaterialKind, WorldState } from '../../../core/contracts';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import { KitSink, LFrame } from '../dynamic/propGeo';
import { BRIDGE } from './gorgeBridgeSpec';
import {
  buildBoxcar, buildDeckSection, buildFlatcar, buildLoco, buildPylonLegs, buildTanker, newParts, PART_KEYS,
  TRACK_Z, type PartKey, type Parts,
} from './gorgeBridgeGeo';
import {
  type BlinkerBatch, type Canyon, blinkPulse, clamp01, lerp, member, mergeWithMatrices, sagLine, smooth01, tubePath, zoneX, ZONE_Z,
} from './gorgeCommon';
import {
  buildRingGeometry, buildSplashColumnGeometry, buildSpriteGeometry, createFoamRingMaterial, createGlowMaterial,
  createSparkMaterial, createSplashColumnMaterial, createSprayMaterial, newUniform, type SpriteSeed,
} from './gorgeFx';

// ───────────────────────────── constants ─────────────────────────────

const PART_MATERIAL: Record<PartKey, MaterialKind> = { rust: 'rustSteel', dark: 'darkConcrete', hazard: 'hazard' };
const CABLE_Z = 6.95;
const LEG_Z = BRIDGE.legZ;
const CABLE_TOP = BRIDGE.towerTop + 0.5;
const CABLE_SAG = 8.6;
const CABLE_R = 0.24;
const HANGER_COUNT = 20;
const HANGER_DX = 3;
const HANGER_X0 = -28.5;
const BREAK_Y = BRIDGE.breakY;
const MAIN_N = 48;
const SIDE_N = 10;
const TUBE_SEG = 6;
/** Seconds after the splashdown during which poses, cables and hangers keep moving (bounce, whip). */
const SETTLE = 9;
/** Seconds after the splashdown that the water column / spray / ring play. */
const SPLASH_T = 8;
const WELD = { x: -BRIDGE.pylonU - 1.5, y: 25.2, z: LEG_Z + 0.95 } as const;

type Rnd = () => number;
interface Pose { p: THREE.Vector3; q: THREE.Quaternion }
const pose = (x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0): Pose => ({
  p: new THREE.Vector3(x, y, z), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')),
});

interface Body {
  name: string;
  rest: Pose;
  wreck: Pose;
  /** Start of this body's fall as a fraction of the collapse, exponent of its drop (2 = free fall from rest). */
  delay: number;
  power: number;
  tumble: number;
  seed: number;
  bounce: number;
  ids: Partial<Record<PartKey, number>>;
  m: THREE.Matrix4;
  parts: Parts;
  bounds: THREE.Box3;
}

export interface BridgeHandles {
  /** For tests: aftermath and rest centres in the bridge-local frame, local bounds, and the frame itself. */
  bodies: ReadonlyArray<{ name: string; wreck: THREE.Vector3; wreckQuat: THREE.Quaternion; rest: THREE.Vector3; bounds: THREE.Box3 }>;
  frame: { x: number; y: number; z: number; yaw: number };
  deckEnds: { left: number; right: number };
  /** The look of the last update: 0 intact, 1 collapsing, 2 impacted. */
  readMode(): 0 | 1 | 2;
  /** Current bridge-local matrix of a body (deck sections 'deck0'..'deck5', cars, 'pylonTop'). */
  readBody(name: string, out: THREE.Matrix4): boolean;
}

// ───────────────────────────── dynamic tube set ─────────────────────────────

const _T = new THREE.Vector3();
const _N = new THREE.Vector3();
const _B = new THREE.Vector3();

/** Several tubes (n points each) in ONE geometry whose positions/normals are rewritten from polylines. */
class TubeSet {
  readonly geo = new THREE.BufferGeometry();
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array;
  private readonly off: number[] = [];

  constructor(private readonly counts: readonly number[], private readonly seg: number) {
    let nv = 0;
    let ni = 0;
    for (const n of counts) { this.off.push(nv); nv += n * (seg + 1); ni += (n - 1) * seg * 6; }
    this.pos = new Float32Array(nv * 3);
    this.nrm = new Float32Array(nv * 3);
    const idx = new Uint16Array(ni);
    let o = 0;
    for (let k = 0; k < counts.length; k++) {
      const n = counts[k]!;
      for (let i = 0; i < n - 1; i++) {
        for (let j = 0; j < seg; j++) {
          const a = this.off[k]! + i * (seg + 1) + j;
          const b = a + 1;
          const c = a + seg + 1;
          const d = c + 1;
          idx[o++] = a; idx[o++] = b; idx[o++] = c;
          idx[o++] = b; idx[o++] = d; idx[o++] = c;
        }
      }
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nv * 2), 2));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, 0), 90);
    this.geo.boundingBox = new THREE.Box3(new THREE.Vector3(-90, -5, -30), new THREE.Vector3(90, 60, 30));
  }

  /** Rewrite tube k from the polyline pts (n xyz triples) with radius r (parallel-transport frames). */
  set(k: number, pts: Float32Array, r: number): void {
    const n = this.counts[k]!;
    const seg = this.seg;
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(n - 1, i + 1);
      _T.set(pts[i1 * 3]! - pts[i0 * 3]!, pts[i1 * 3 + 1]! - pts[i0 * 3 + 1]!, pts[i1 * 3 + 2]! - pts[i0 * 3 + 2]!);
      if (_T.lengthSq() < 1e-10) _T.set(1, 0, 0);
      _T.normalize();
      if (i === 0) {
        _N.set(0, 1, 0);
        if (Math.abs(_T.y) > 0.95) _N.set(1, 0, 0);
      }
      _N.addScaledVector(_T, -_N.dot(_T)).normalize();
      _B.crossVectors(_T, _N);
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const v = (this.off[k]! + i * (seg + 1) + j) * 3;
        const nx = _N.x * c + _B.x * s;
        const ny = _N.y * c + _B.y * s;
        const nz = _N.z * c + _B.z * s;
        this.nrm[v] = nx; this.nrm[v + 1] = ny; this.nrm[v + 2] = nz;
        this.pos[v] = pts[i * 3]! + nx * r; this.pos[v + 1] = pts[i * 3 + 1]! + ny * r; this.pos[v + 2] = pts[i * 3 + 2]! + nz * r;
      }
    }
  }

  flush(): void {
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('normal').needsUpdate = true;
  }
}

/** Bridge-local (x, y) path of the aftermath cable that goes under: left bridgehead, river bed, up the right tower. */
const WRECK_CABLE_SUNK: ReadonlyArray<readonly [number, number]> = [
  [-33, 9.4], [-29.5, 1.5], [-25, -2.6], [-8, -3.6], [10, -3.6], [24, -2.8], [27.8, -0.6], [29.4, 8], [30.4, 21], [BRIDGE.pylonU, BRIDGE.towerTop + 0.3],
];

/** n points (x, y, 0) spread by arc length along a polyline. */
function cableAlong(path: ReadonlyArray<readonly [number, number]>, n: number): Float32Array {
  const len = [0];
  for (let i = 1; i < path.length; i++) len.push(len[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const d = (len[len.length - 1]! * i) / (n - 1);
    let k = 0;
    while (k < path.length - 2 && len[k + 1]! < d) k++;
    const t = clamp01((d - len[k]!) / Math.max(1e-6, len[k + 1]! - len[k]!));
    out[i * 3] = lerp(path[k]![0], path[k + 1]![0], t);
    out[i * 3 + 1] = lerp(path[k]![1], path[k + 1]![1], t);
  }
  return out;
}

// ───────────────────────────── the bridge ─────────────────────────────

const ONE = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _eu = new THREE.Euler();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export function buildBridge(ctx: BuildContext, canyon: Canyon, blink: BlinkerBatch): BridgeHandles {
  const fr = ctx.frame(0, BRIDGE.s, 0, 0);
  const catIndexInit = ctx.layout.catastrophes.findIndex((c) => c.id === BRIDGE.catastropheId);
  const catDef = catIndexInit >= 0 ? ctx.layout.catastrophes[catIndexInit]! : null;
  const baseFall = catDef ? Math.max(0.5, catDef.impactDelay) : 2.7;
  const detail = ctx.q.detail;
  const density = ctx.q.density;
  const rndB = ctx.rng('gorge:bridge');

  const root = new THREE.Group();
  root.name = 'gorge:bridge';
  root.position.set(fr.cx, fr.cy, fr.cz);
  root.rotation.y = fr.yaw;
  root.updateMatrixWorld(true);
  ctx.root.add(root);
  const toWorld = (x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 => out.set(x, y, z).applyMatrix4(root.matrixWorld);
  const Fb = new LFrame(fr.cx, fr.cy, fr.cz, fr.yaw);
  const sink = new KitSink(ctx.kit, zoneX(fr.cx), ZONE_Z);
  const owned: Array<{ dispose(): void }> = [];

  // ── abutments: where the canyon walls stand at deck / anchor height ──
  const wallMin = (side: -1 | 1, y0: number, y1: number): number => {
    let m = Infinity;
    for (const ds of [-9, -4.5, 0, 4.5, 9]) {
      for (let y = y0; y <= y1; y += 3) {
        const u = canyon.wallU(BRIDGE.s + ds, side, fr.cy + y);
        if (!Number.isNaN(u)) m = Math.min(m, u);
      }
    }
    return Number.isFinite(m) ? m : fr.halfWidth + 4;
  };
  const frontL = wallMin(-1, 14, 32) - 2.0;
  const frontR = wallMin(1, 14, 32) - 2.0;
  const anchL = wallMin(-1, 30, 38) - 1.4;
  const anchR = wallMin(1, 30, 38) - 1.4;
  const xl = -frontL;
  const xr = frontR;
  const Ls = (xr - xl) / BRIDGE.sections;
  const secX = (i: number): number => xl + (i + 0.5) * Ls;
  const sectionOf = (x: number): number => Math.max(0, Math.min(BRIDGE.sections - 1, Math.floor((x - xl) / Ls)));
  const hangerX: number[] = [];
  for (let k = 0; k < HANGER_COUNT; k++) hangerX.push(HANGER_X0 + k * HANGER_DX);

  // ── bodies: 6 deck sections, 5 freight cars, the toppling pylon top ──
  const bodies: Body[] = [];
  const addBody = (
    name: string, rest: Pose, wreck: Pose, delay: number, power: number, tumble: number, bounce: number,
    build: (p: Parts) => void,
  ): Body => {
    const parts = newParts();
    build(parts);
    const b: Body = { name, rest, wreck, delay, power, tumble, seed: bodies.length * 1.7 + 0.3, bounce, ids: {}, m: new THREE.Matrix4(), parts, bounds: new THREE.Box3() };
    bodies.push(b);
    return b;
  };
  const secWreck: Array<[number, number, number, number, number, number]> = [
    [-33.0, 3.4, -10.0, -0.3, 0.1, -0.46], // left bank, left end resting against the wall base
    [-21.0, 1.2, -15.5, 0.16, 1.34, 0.06], // standing on edge inside the wreck obstacle
    [-8.0, -3.9, -13.0, -0.12, 0.28, 0.2], // sunk below the surface in the free lane
    [6.0, -4.4, -17.0, 0.18, -0.25, 0.1],
    [19.0, -5.0, -16.0, -0.08, 0.2, 0.05],
    [31.0, -4.2, -11.0, -0.2, 0.1, 0.22],
  ];
  const flareSpec = [{ sec: 0, z: 5.6, f: -0.18 }, { sec: 2, z: -5.6, f: 0.1 }, { sec: 4, z: 5.6, f: -0.1 }];
  for (let i = 0; i < BRIDGE.sections; i++) {
    const rnd = ctx.rng(`gorge:deck${i}`);
    addBody(`deck${i}`, pose(secX(i), BRIDGE.deckY, 0), pose(...secWreck[i]!), i * 0.045, 2.0, 0.07 + 0.02 * i, 0.5, (p) => {
      buildDeckSection(p, rnd, Ls, { left: i > 0, right: i < BRIDGE.sections - 1 }, detail);
      for (const hx of hangerX) {
        if (sectionOf(hx) !== i) continue;
        for (const sg of [-1, 1]) {
          p.rust.boxAt(hx - secX(i), -0.55, sg * 6.35, 0.32, 0.4, 1.3);
          p.dark.boxAt(hx - secX(i), -0.3, sg * 6.95, 0.28, 0.3, 0.3);
        }
      }
      for (const f of flareSpec) {
        if (f.sec !== i) continue;
        p.rust.boxAt(f.f * Ls, 0.34, f.z, 0.28, 0.12, 0.28);
        p.red.cyl(xf(f.f * Ls, 0.38, f.z), 0.05, 0.05, 0.55, 6, 'both');
      }
    });
  }
  const onSection = (sec: number, lx: number, ly: number, lz: number, yaw: number, pitch: number, roll: number): Pose => {
    const w = secWreck[sec]!;
    const base = new THREE.Matrix4().compose(
      new THREE.Vector3(w[0], w[1], w[2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(w[4], w[3], w[5], 'YXZ')), ONE,
    );
    const p = new THREE.Vector3(lx, ly, lz).applyMatrix4(base);
    const q = new THREE.Quaternion().setFromRotationMatrix(base).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')));
    return { p, q };
  };
  const RAIL = BRIDGE.deckY + 0.33;
  const rl = (n: string): Rnd => ctx.rng(`gorge:car:${n}`);
  const bLoco = addBody('loco', pose(-23, RAIL, TRACK_Z[1]), pose(-25.5, 0.2, -3.0, 0.45, 1.25, -0.2), 0.0, 2.1, 0.14, 0.9, (p) => buildLoco(p, rl('loco'), detail));
  const bBoxA = addBody('boxcarA', pose(-2.5, RAIL, TRACK_Z[1]), onSection(0, 0.6, 0.35, 1.5, 0.12, 0.0, 0.12), 0.0, 2.2, 0.12, 0.4, (p) => buildBoxcar(p, rl('boxA'), 0, detail));
  const bTank = addBody('tanker', pose(14.6, RAIL, TRACK_Z[1]), pose(-31.6, 1.7, 4.2, 0.3, 0.6, -0.28), 0.04, 2.1, 0.15, 0.7, (p) => buildTanker(p, rl('tank'), detail));
  addBody('flatcar', pose(-15.5, RAIL, TRACK_Z[0]), pose(22.0, -5.6, -15.0, 0.3, 0.35, 0.15), 0.1, 2.2, 0.1, 0.2, (p) => buildFlatcar(p, rl('flat'), detail));
  const bBoxB = addBody('boxcarB', pose(0.5, RAIL, TRACK_Z[0]), pose(31.8, -3.9, -8.0, -0.5, 1.0, 0.3), 0.14, 2.2, 0.12, 0.3, (p) => buildBoxcar(p, rl('boxB'), 1, detail));

  // the pylon top (above BREAK_Y) of the LEFT tower: body-local origin = its pivot on the break plane
  const tx = -BRIDGE.pylonU;
  type TP = { rust: GeoBuilder; dark: GeoBuilder; hazard: GeoBuilder };
  const portalFrame = (tp: TP, base: THREE.Matrix4 | null, cx: number, ya: number, yb: number): void => {
    for (const y of [ya, yb]) member(tp.rust, base, cx, y, -LEG_Z, cx, y, LEG_Z, 0.62, 0.62, 1, 0, 0);
    member(tp.rust, base, cx, ya, -LEG_Z + 0.9, cx, yb, LEG_Z - 0.9, 0.3, 0.3, 1, 0, 0);
    member(tp.rust, base, cx, ya, LEG_Z - 0.9, cx, yb, -LEG_Z + 0.9, 0.3, 0.3, 1, 0, 0);
    for (const sz of [-1, 1]) {
      const m = xf(cx, (ya + yb) / 2, sz * (LEG_Z - 0.9), 0.5, yb - ya, 0.5);
      tp.dark.box(base ? new THREE.Matrix4().multiplyMatrices(base, m) : m);
    }
  };
  const saddles = (tp: TP, base: THREE.Matrix4 | null, cx: number): void => {
    for (const sz of [-1, 1]) {
      const m = xf(cx, BRIDGE.towerTop - 0.3, sz * LEG_Z, 2.7, 0.9, 2.3);
      tp.dark.box(base ? new THREE.Matrix4().multiplyMatrices(base, m) : m);
      const m2 = xf(cx, CABLE_TOP - 0.55, sz * CABLE_Z, 1.6, 0.4, 1.4);
      tp.rust.box(base ? new THREE.Matrix4().multiplyMatrices(base, m2) : m2);
    }
    // aviation-orange band on the crown beam
    const m3 = xf(cx, BRIDGE.towerTop - 1.0, 0, 1.3, 0.5, LEG_Z * 2 - 1.0);
    tp.hazard.box(base ? new THREE.Matrix4().multiplyMatrices(base, m3) : m3);
  };
  const pivotBase = new THREE.Matrix4().makeTranslation(-tx, -BREAK_Y, 0);
  addBody('pylonTop', pose(tx, BREAK_Y, 0), pose(tx - 0.4, BREAK_Y - 0.7, 0.3, 0.12, 0.08, 0.86), 0.0, 1.7, 0.05, 0.0, (p) => {
    const tp: TP = { rust: p.rust, dark: p.dark, hazard: p.hazard };
    buildPylonLegs(tp, pivotBase, tx, BREAK_Y, BRIDGE.towerTop - 0.4, false, rndB);
    portalFrame(tp, pivotBase, tx, 31.0, 36.0);
    saddles(tp, pivotBase, tx);
  });

  // ── batched meshes: one per material, every body an instance ──
  const batches = new Map<PartKey, THREE.BatchedMesh>();
  const castShadow = ctx.q.castShadow;
  for (const key of PART_KEYS) {
    let verts = 0;
    let idx = 0;
    for (const b of bodies) { verts += b.parts[key].vertexCount; idx += b.parts[key].triangleCount * 3; }
    if (verts === 0) continue;
    const bm = new THREE.BatchedMesh(bodies.length, verts, idx, ctx.materials.surface(PART_MATERIAL[key]));
    bm.name = `gorge:bridge:${key}`;
    bm.frustumCulled = false;
    bm.perObjectFrustumCulled = false;
    bm.sortObjects = false;
    bm.castShadow = castShadow;
    bm.receiveShadow = true;
    for (const b of bodies) {
      if (b.parts[key].triangleCount === 0) continue;
      const geo = b.parts[key].build(false);
      if (geo.boundingBox) b.bounds.union(geo.boundingBox);
      const gid = bm.addGeometry(geo);
      b.ids[key] = bm.addInstance(gid);
      geo.dispose();
    }
    root.add(bm);
    batches.set(key, bm);
    owned.push(bm);
  }
  for (const b of bodies) for (const key of PART_KEYS) b.parts[key].clear();

  // ───────────── static kit: pylon feet details, towers, abutments, anchorages, right side spans ─────────────
  const conc = sink.surface('concrete');
  const darkc = sink.surface('darkConcrete');
  const rust = sink.surface('rustSteel');
  const hazard = sink.surface('hazard');
  const carbon = darkc;
  const kitTp: TP = { rust, dark: darkc, hazard };
  const stumpRnd = ctx.rng('gorge:hangers');

  // towers: base plates on the concrete feet, lattice legs, portals, saddles; the left one stops at the break
  for (const side of [-1, 1]) {
    const cx = side * BRIDGE.pylonU;
    for (const sz of [-1, 1]) {
      darkc.box(Fb.m(cx, BRIDGE.footTop + 0.18, sz * LEG_Z, 3.9, 0.4, 2.7));
      for (const dx of [-1.4, 1.4]) for (const dz of [-0.9, 0.9]) rust.box(Fb.m(cx + dx, BRIDGE.footTop + 0.52, sz * LEG_Z + dz, 0.22, 0.28, 0.22));
    }
    // the lattice legs up to BRIDGE.legSplit (and the left stump) belong to the pier obstacles (dynamic/obstacles.ts,
    // sector:gorge), so each pylon is drawn once; this module adds the crown of the right pylon and the portal frames
    if (side > 0) buildPylonLegs(kitTp, Fb.base, cx, BRIDGE.legSplit, BRIDGE.towerTop - 0.4, false, rndB);
    portalFrame(kitTp, Fb.base, cx, 13.6, 17.4);
    if (side > 0) {
      portalFrame(kitTp, Fb.base, cx, 31.0, 36.0);
      saddles(kitTp, Fb.base, cx);
    }
    // warning lamps (red aircraft blink) on the crowns; low portal lamps on the stump
    const ph = side < 0 ? 0.0 : 0.37;
    if (side > 0) for (const sz of [-1, 1]) blink.add(...(toWorld(cx, BRIDGE.towerTop + 0.9, sz * LEG_Z, _v1).toArray() as [number, number, number]), 0.34, ph + (sz > 0 ? 0.5 : 0), 8);
    else for (const sz of [-1, 1]) blink.add(...(toWorld(cx, 17.9, sz * (LEG_Z - 0.5), _v1).toArray() as [number, number, number]), 0.3, ph + (sz > 0 ? 0.5 : 0), 8);
  }

  // abutments: concrete bridgeheads with a rail portal, bearing corbel and an anchorage house above
  const stainRnd = ctx.rng('gorge:abut');
  for (const sg of [-1, 1] as const) {
    const front = sg < 0 ? frontL : frontR;
    const anch = sg < 0 ? anchL : anchR;
    conc.box(Fb.m(sg * (front + 4.5), 22.5, 0, 9, 17, 15.5));
    conc.box(Fb.m(sg * (front + 3.0), 31.35, 0, 7.6, 0.8, 16.4));
    conc.box(Fb.m(sg * (front - 0.8), 17.4, 0, 1.8, 1.4, 12.8));
    for (const y of [15.2, 20.6, 31.0]) darkc.box(Fb.m(sg * (front - 0.12), y, 0, 0.36, 0.34, 15.8));
    carbon.box(Fb.m(sg * (front - 0.06), 27.0, 0, 0.3, 5.8, 7.4));
    for (const z of [-4.6, 4.6]) conc.box(Fb.m(sg * (front - 0.32), 27.2, z, 0.7, 6.6, 1.4));
    conc.box(Fb.m(sg * (front - 0.36), 30.6, 0, 0.8, 1.4, 11.8));
    for (let k = 0; k < 12; k++) (k % 2 ? darkc : hazard).box(Fb.m(sg * (front - 0.8), 29.8, -5.5 + k * 1.0 + 0.5, 0.06, 0.34, 0.95));
    for (const tz of TRACK_Z) for (const dz of [-0.72, 0.72]) rust.box(Fb.m(sg * (front + 1.9), 24.23, tz + dz, 3.9, 0.2, 0.12));
    for (const tz of TRACK_Z) for (let k = 0; k < 4; k++) rust.box(Fb.m(sg * (front + 0.4 + k * 0.85), 24.05, tz, 0.26, 0.2, 2.5));
    for (const z of [-5.4, 5.4]) {
      rust.box(Fb.m(sg * (front - 0.3), 18.3, z, 1.1, 0.36, 1.25));
      for (const dz of [-0.4, 0.4]) darkc.box(Fb.m(sg * (front - 0.3), 18.55, z + dz, 0.14, 0.14, 0.14));
    }
    // weeping stains under the string courses
    for (let k = 0; k < 7; k++) {
      const hh = 1.6 + stainRnd() * 3.6;
      const yy = [20.4, 15.0, 30.8][k % 3]! - hh / 2;
      darkc.box(Fb.m(sg * (front - 0.35), yy, (stainRnd() - 0.5) * 14, 0.04, hh, 0.22 + stainRnd() * 0.5));
    }
    // signal mast with lamps
    carbon.box(Fb.m(sg * (front - 0.6), 26.0, 6.6, 0.16, 4.4, 0.16));
    sink.emissive('#ffb347', 2.6).sphere(xf(...toWorld(sg * (front - 0.6), 28.4, 6.6, _v1).toArray() as [number, number, number], 0.24, 0.24, 0.24), 8, 5);
    // anchorage house and splay sleeves
    conc.box(Fb.m(sg * (anch + 3.6), 34.4, 0, 7.2, 6.4, 10.2));
    conc.box(Fb.m(sg * (anch + 0.9), 37.6, 0, 3.0, 0.7, 10.8));
    darkc.box(Fb.m(sg * (anch + 0.1), 34.4, 0, 0.3, 5.4, 9.0));
    for (const cz of [-CABLE_Z, CABLE_Z]) {
      rust.cyl(Fb.m(sg * (anch + 0.2), 33.4, cz, 1, 1, 1, 0, 0, sg < 0 ? -Math.PI / 2 : Math.PI / 2), 0.62, 0.46, 1.9, 8, 'both');
      conc.box(Fb.m(sg * (anch + 0.15), 33.4, cz, 0.5, 2.6, 2.6));
    }
  }
  // right side spans (static): tower saddle to anchorage
  {
    const kitCable = sink.surface('paintedSteel');
    for (const cz of [-CABLE_Z, CABLE_Z]) {
      const pts = sagLine(BRIDGE.pylonU, CABLE_TOP - 0.2, cz, anchR - 0.3, 33.4, cz, 0.35, SIDE_N);
      tubePath(kitCable, pts, CABLE_R, TUBE_SEG, Fb.base);
    }
  }

  // ───────────── cables: dynamic tube set (left side span + main span, per cable) ─────────────
  const tubes = new TubeSet([SIDE_N, MAIN_N, SIDE_N, MAIN_N], TUBE_SEG);
  owned.push(tubes.geo);
  const cableMesh = new THREE.Mesh(tubes.geo, ctx.materials.surface('paintedSteel'));
  cableMesh.name = 'gorge:bridge:cables';
  cableMesh.frustumCulled = false;
  cableMesh.castShadow = castShadow;
  root.add(cableMesh);
  const cableRestSide: Float32Array[] = [];
  const cableWreckSide: Float32Array[] = [];
  const cableRestMain: Float32Array[] = [];
  const cableWreckMain: Float32Array[] = [];
  const cableMain: Float32Array[] = [new Float32Array(MAIN_N * 3), new Float32Array(MAIN_N * 3)];
  const cableSide: Float32Array[] = [new Float32Array(SIDE_N * 3), new Float32Array(SIDE_N * 3)];
  const bez = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, t: number): [number, number] => {
    const u = 1 - t;
    return [u * u * ax + 2 * u * t * bx + t * t * cx, u * u * ay + 2 * u * t * by + t * t * cy];
  };
  const dropPath: Array<[number, number]> = [[-anchL, 33.4], [-frontL + 0.5, 31.9], [-frontL + 0.35, 22], [-frontL + 0.8, 10], [-frontL + 1.4, 1.8]];
  [-1, 1].forEach((sg, c) => {
    const z = sg * CABLE_Z;
    // intact: left side span A_L -> T_L; main span catenary T_L -> T_R
    cableRestSide.push(sagLine(-anchL, 33.4, z, -BRIDGE.pylonU, CABLE_TOP - 0.2, z, 0.35, SIDE_N));
    const rm = new Float32Array(MAIN_N * 3);
    for (let i = 0; i < MAIN_N; i++) {
      const t = i / (MAIN_N - 1);
      const x = lerp(-BRIDGE.pylonU, BRIDGE.pylonU, t);
      rm[i * 3] = x; rm[i * 3 + 1] = CABLE_TOP - 0.2 - CABLE_SAG * 4 * t * (1 - t); rm[i * 3 + 2] = z;
    }
    cableRestMain.push(rm);
    // wreck: the side span slumps over the bridgehead and hangs down its face
    const ws = new Float32Array(SIDE_N * 3);
    for (let i = 0; i < SIDE_N; i++) {
      const f = (i / (SIDE_N - 1)) * (dropPath.length - 1);
      const k = Math.min(dropPath.length - 2, Math.floor(f));
      const a = dropPath[k]!;
      const b = dropPath[k + 1]!;
      const t = f - k;
      ws[i * 3] = lerp(a[0], b[0], t) - (sg < 0 ? 0 : 0); ws[i * 3 + 1] = lerp(a[1], b[1], t); ws[i * 3 + 2] = z + (i / SIDE_N) * 0.7 * sg;
    }
    cableWreckSide.push(ws);
    // wreck: neither cable may cross the lanes within a boat's reach (nothing collides with a cable). The approach-side one
    // runs down the surviving right tower into the river and lies on the bed until it surfaces at the left bridgehead; the
    // other stays draped high from the right tower to the broken left stump.
    const wm = c === 0
      ? cableAlong(WRECK_CABLE_SUNK, MAIN_N)
      : (() => {
        const out = new Float32Array(MAIN_N * 3);
        for (let i = 0; i < MAIN_N; i++) {
          const t = i / (MAIN_N - 1);
          const [x, y] = bez(-33, 17.5, -3, 9.5, BRIDGE.pylonU, CABLE_TOP - 0.2, t);
          out[i * 3] = x; out[i * 3 + 1] = y;
        }
        return out;
      })();
    for (let i = 0; i < MAIN_N; i++) wm[i * 3 + 2] = z + (1 - i / (MAIN_N - 1)) * (c === 0 ? -3.5 : 2.5);
    cableWreckMain.push(wm);
  });

  // hangers: one instanced box mesh
  const hangerGeo = new THREE.BoxGeometry(1, 1, 1);
  owned.push(hangerGeo);
  const hangers = new THREE.InstancedMesh(hangerGeo, ctx.materials.surface('paintedSteel'), HANGER_COUNT * 2);
  hangers.name = 'gorge:bridge:hangers';
  hangers.frustumCulled = false;
  hangers.castShadow = false;
  hangers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(hangers);
  owned.push(hangers);
  interface Hanger { x: number; c: number; body: number; lx: number; lz: number; len: number; snap: number; ax: number; az: number; ph: number; rest: number }
  const hangerList: Hanger[] = [];
  for (let c = 0; c < 2; c++) {
    const sg = c === 0 ? -1 : 1;
    hangerX.forEach((x, k) => {
      const body = sectionOf(x);
      const t = (x + BRIDGE.pylonU) / (2 * BRIDGE.pylonU);
      const yTop = CABLE_TOP - 0.2 - CABLE_SAG * 4 * t * (1 - t);
      const yBot = BRIDGE.deckY - 0.3;
      hangerList.push({
        x, c, body, lx: x - secX(body), lz: sg * CABLE_Z, len: yTop - yBot,
        snap: 0.02 + ((x - xl) / (xr - xl)) * 0.3, ax: (stumpRnd() - 0.5) * 1.1, az: (stumpRnd() - 0.5) * 1.1, ph: stumpRnd() * 6.28, rest: (stumpRnd() - 0.5) * 0.12 + k * 0,
      });
    });
  }

  // ───────────── effects ─────────────
  const clock = ctx.fx.time;
  const sparkGate = newUniform(1);
  const spraySince = newUniform(0);
  const sprayGate = newUniform(0);
  const glowGate = newUniform(1);
  const splash = { since: newUniform(0), life: newUniform(0) };

  // welding arcs and popping rivets (looping ballistic sprites)
  const sparkRnd = ctx.rng('gorge:sparks');
  const seeds: SpriteSeed[] = [];
  const nSparks = Math.max(24, Math.round(72 * density));
  for (let i = 0; i < nSparks; i++) {
    const a = sparkRnd() * Math.PI * 2;
    const sp = 0.5 + sparkRnd() * 3.4;
    seeds.push({
      x: WELD.x + (sparkRnd() - 0.5) * 0.4, y: WELD.y + (sparkRnd() - 0.5) * 0.5, z: WELD.z + (sparkRnd() - 0.5) * 0.4,
      vx: Math.cos(a) * sp - 1.2, vy: (sparkRnd() - 0.35) * 2.4, vz: Math.sin(a) * sp,
      size: 0.16 + sparkRnd() * 0.22, life: 2.4 + sparkRnd() * 1.1, phase: sparkRnd(), tint: sparkRnd() * 0.5,
    });
  }
  for (let i = 0; i < Math.max(3, Math.round(7 * density)); i++) {
    const a = sparkRnd() * Math.PI * 2;
    seeds.push({
      x: WELD.x, y: WELD.y, z: WELD.z, vx: Math.cos(a) * (3 + sparkRnd() * 3) - 2, vy: 1 + sparkRnd() * 3, vz: Math.sin(a) * (3 + sparkRnd() * 3),
      size: 0.34 + sparkRnd() * 0.12, life: 3.0 + sparkRnd() * 1.2, phase: sparkRnd(), tint: 1,
    });
  }
  // rising embers above each emergency flare (tint >= 2 selects the ember behaviour in the spark material)
  const emberRnd = ctx.rng('gorge:embers');
  const nEmber = Math.max(4, Math.round(10 * density));
  for (const f of flareSpec) {
    for (let i = 0; i < nEmber; i++) {
      seeds.push({
        x: secX(f.sec) + f.f * Ls + (emberRnd() - 0.5) * 0.5, y: BRIDGE.deckY + 1.0 + emberRnd() * 0.8, z: f.z + (emberRnd() - 0.5) * 0.5,
        vx: (emberRnd() - 0.5) * 1.1, vy: 1.4 + emberRnd() * 1.8, vz: (emberRnd() - 0.5) * 1.1,
        size: 0.1 + emberRnd() * 0.12, life: 1.6 + emberRnd() * 1.6, phase: emberRnd(), tint: 2,
      });
    }
  }
  const sparkGeo = buildSpriteGeometry(seeds);
  const sparkMat = createSparkMaterial(clock, sparkGate, 0.15);
  const sparkMesh = new THREE.Mesh(sparkGeo, sparkMat);
  sparkMesh.name = 'gorge:sparks';
  sparkMesh.frustumCulled = false;
  sparkMesh.renderOrder = 6;
  root.add(sparkMesh);
  owned.push(sparkGeo, sparkMat);

  // flare + arc glows (one sprite batch): tint 0 = orange flare, 1 = blue-white arc
  const flareLocal: THREE.Vector3[] = flareSpec.map((f) => new THREE.Vector3(secX(f.sec) + f.f * Ls, BRIDGE.deckY + 0.9, f.z));
  const glowSeeds: SpriteSeed[] = flareLocal.map((p, i) => ({ x: p.x, y: p.y, z: p.z, vx: 0, vy: 0, vz: 0, size: 9, life: 1, phase: 0.13 * (i + 1), tint: 0 }));
  glowSeeds.push({ x: WELD.x, y: WELD.y, z: WELD.z, vx: 0, vy: 0, vz: 0, size: 6.5, life: 1, phase: 0.77, tint: 1 });
  const glowGeo = buildSpriteGeometry(glowSeeds);
  const glowMat = createGlowMaterial(clock, glowGate, '#ff7d22', 2.4, '#9fc4ff', 3.4);
  const glowMesh = new THREE.Mesh(glowGeo, glowMat);
  glowMesh.name = 'gorge:glows';
  glowMesh.frustumCulled = false;
  glowMesh.renderOrder = 7;
  root.add(glowMesh);
  owned.push(glowGeo, glowMat);

  // emergency flares along the deck: ONE merged flame mesh (burns while the bridge stands and for the first moments of the fall)
  const flareGeos: THREE.BufferGeometry[] = [];
  const flaresGroup = new THREE.Group();
  flaresGroup.name = 'gorge:flares';
  root.add(flaresGroup);
  {
    const items: Array<{ geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }> = [];
    let mat: THREE.Material | null = null;
    flareSpec.forEach((f, i) => {
      const fl = ctx.fx.flame({ height: 2.1 + (i % 2) * 0.4, width: 1.2, color: '#ff7a1a', intensity: 1.9 }) as THREE.Mesh;
      mat = fl.material as THREE.Material;
      items.push({ geo: fl.geometry, matrix: new THREE.Matrix4().makeTranslation(secX(f.sec) + f.f * Ls, BRIDGE.deckY + 0.62, f.z) });
    });
    const g = mergeWithMatrices(items);
    if (g && mat) {
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = 'gorge:flares:flames';
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      flaresGroup.add(mesh);
      flareGeos.push(g);
    }
  }

  // burning wreck: two merged flame meshes at the aftermath poses
  const burn: THREE.Mesh[] = [];
  const burnLightPos: THREE.Vector3[] = [];
  const burnGeos: THREE.BufferGeometry[] = [];
  {
    const evalWreck = (b: Body): THREE.Matrix4 => new THREE.Matrix4().compose(b.wreck.p, b.wreck.q, ONE);
    const spots: Array<{ b: Body; lx: number; ly: number; lz: number; h: number; w: number; grp: number }> = [
      { b: bBoxA, lx: -3.6, ly: 4.7, lz: 0.2, h: 8.0, w: 4.6, grp: 0 }, { b: bBoxA, lx: 2.8, ly: 4.4, lz: -0.3, h: 5.8, w: 3.6, grp: 0 },
      { b: bLoco, lx: -3.0, ly: 2.8, lz: 0.0, h: 7.4, w: 4.8, grp: 0 }, { b: bTank, lx: 0.5, ly: 3.8, lz: 0.0, h: 6.6, w: 4.2, grp: 0 },
      { b: bodies[0]!, lx: 3.0, ly: 0.6, lz: 0.0, h: 5.0, w: 3.4, grp: 0 }, { b: bodies[1]!, lx: -1.0, ly: -1.0, lz: 1.5, h: 7.0, w: 4.6, grp: 1 },
      { b: bBoxB, lx: 0.2, ly: 3.2, lz: 0.0, h: 6.0, w: 4.0, grp: 1 }, { b: bodies[2]!, lx: -4.0, ly: 0.8, lz: 2.0, h: 4.2, w: 3.2, grp: 1 },
    ];
    const proto: THREE.Mesh | null = ctx.fx.flame({ height: 1, width: 1, color: '#ff7a1a', intensity: 1.6 }) as THREE.Mesh;
    const grpItems: Array<Array<{ geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }>> = [[], []];
    spots.forEach((s, i) => {
      const f = ctx.fx.flame({ height: s.h, width: s.w, color: '#ff7a1a', intensity: 1.6 }) as THREE.Mesh;
      const m = evalWreck(s.b).multiply(new THREE.Matrix4().makeTranslation(s.lx, s.ly, s.lz));
      // keep the flames upright in the bridge frame whatever the wreck tilt
      const pos = new THREE.Vector3().setFromMatrixPosition(m);
      grpItems[s.grp]!.push({ geo: f.geometry, matrix: new THREE.Matrix4().makeTranslation(pos.x, Math.max(pos.y, 0.2), pos.z) });
      if (i % 2 === 0 || s.h > 4.5) burnLightPos.push(pos.clone().setY(Math.max(pos.y + 1.2, 1.2)));
    });
    for (const items of grpItems) {
      const g = mergeWithMatrices(items);
      if (!g) continue;
      const mesh = new THREE.Mesh(g, proto.material);
      mesh.name = 'gorge:burn';
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 5;
      root.add(mesh);
      burn.push(mesh);
      burnGeos.push(g);
    }
  }

  // collapse splash: foam wall, foam ring, ballistic spray, mist burst
  const splashCentre = new THREE.Vector3(-2, 0, -9);
  const columnGeo = buildSplashColumnGeometry(30, 7, 35, Math.round(44 * Math.max(0.6, detail)), 14);
  const columnMat = createSplashColumnMaterial(clock, splash);
  const column = new THREE.Mesh(columnGeo, columnMat);
  column.name = 'gorge:splashColumn';
  column.position.copy(splashCentre);
  column.frustumCulled = false;
  column.visible = false;
  column.renderOrder = 8;
  root.add(column);
  const ringGeo = buildRingGeometry(0.55, Math.round(64 * Math.max(0.6, detail)), 3);
  const ringMat = createFoamRingMaterial(clock, splash);
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.name = 'gorge:foamRing';
  ring.position.set(splashCentre.x, 0.25, splashCentre.z);
  ring.frustumCulled = false;
  ring.visible = false;
  ring.renderOrder = 3;
  root.add(ring);
  const sprayRnd = ctx.rng('gorge:spray');
  const sprays: SpriteSeed[] = [];
  const nSpray = Math.max(90, Math.round(300 * density));
  for (let i = 0; i < nSpray; i++) {
    const x = (sprayRnd() + sprayRnd() + sprayRnd() - 1.5) * 28;
    const big = sprayRnd();
    sprays.push({
      x, y: 0.4, z: splashCentre.z + (sprayRnd() - 0.5) * 10,
      vx: (sprayRnd() - 0.5) * 7 + x * 0.12, vy: 8 + big * big * 24, vz: (sprayRnd() - 0.5) * 20,
      size: 0.5 + sprayRnd() * 1.4, life: 3.2 + sprayRnd() * 2.4, phase: sprayRnd() * 0.9, tint: sprayRnd(),
    });
  }
  const sprayGeo = buildSpriteGeometry(sprays);
  const sprayMat = createSprayMaterial(spraySince, sprayGate);
  const sprayMesh = new THREE.Mesh(sprayGeo, sprayMat);
  sprayMesh.name = 'gorge:spray';
  sprayMesh.frustumCulled = false;
  sprayMesh.visible = false;
  sprayMesh.renderOrder = 9;
  root.add(sprayMesh);
  owned.push(columnGeo, columnMat, ringGeo, ringMat, sprayGeo, sprayMat, ...burnGeos, ...flareGeos);
  const mistC = toWorld(splashCentre.x, 0, splashCentre.z, new THREE.Vector3());
  const mist = { x: mistC.x, y: mistC.y, z: mistC.z, radius: 44, height: 30, density: 0 };
  ctx.mist.push(mist);
  const mist2 = { x: mistC.x, y: mistC.y, z: mistC.z, radius: 26, height: 16, density: 0 };
  ctx.mist.push(mist2);

  // lights: flares (intact), welding arc (weakened pylon), burning wreck (aftermath)
  const lightState = { flare: 1, arc: 1, burn: 0 };
  flareLocal.forEach((p, i) => {
    const w = toWorld(p.x, p.y, p.z, new THREE.Vector3());
    ctx.lights.add({
      x: w.x, y: w.y, z: w.z, color: '#ff8a2e', intensity: 520, distance: 48,
      pulse: (t) => lightState.flare * (0.78 + 0.22 * Math.sin(t * 13 + i * 2.1) * Math.sin(t * 7.3 + i)),
    });
  });
  {
    const w = toWorld(WELD.x, WELD.y, WELD.z, new THREE.Vector3());
    ctx.lights.add({
      x: w.x, y: w.y - 1, z: w.z, color: '#9cc4ff', intensity: 1100, distance: 60,
      pulse: (t) => lightState.arc * (0.25 + 0.75 * Math.abs(Math.sin(t * 41) * Math.sin(t * 23.7 + 1.3) + 0.35 * Math.sin(t * 9.1))),
    });
  }
  burnLightPos.slice(0, 4).forEach((p, i) => {
    const w = toWorld(p.x, p.y, p.z, new THREE.Vector3());
    ctx.lights.add({
      x: w.x, y: w.y, z: w.z, color: '#ff7a1a', intensity: 380, distance: 40,
      pulse: (t) => lightState.burn * (0.72 + 0.28 * Math.sin(t * 11 + i * 1.9) * Math.sin(t * 6.1 + i * 0.7)),
    });
  });
  // slow red beacon on the right crown, in step with the lamp batch
  {
    const w = toWorld(BRIDGE.pylonU, BRIDGE.towerTop + 1.2, 0, new THREE.Vector3());
    ctx.lights.add({ x: w.x, y: w.y, z: w.z, color: '#ff2a1a', intensity: 260, distance: 36, pulse: (t) => blinkPulse(t, 3.1, 0.37) });
  }

  // ───────────── animation ─────────────
  const hangerM = new THREE.Matrix4();
  const hq = new THREE.Quaternion();
  const hs = new THREE.Vector3();
  let mode: 0 | 1 | 2 = 0;
  let lastKey = -1;
  let catIndex = catIndexInit;

  const evalBody = (b: Body, tau: number, ts: number, tImp: number): void => {
    const u = clamp01((tau - b.delay) / Math.max(1e-3, 1 - b.delay));
    const e = u * u * (3 - 2 * u);
    const drop = Math.pow(u, b.power);
    _p.set(lerp(b.rest.p.x, b.wreck.p.x, e), lerp(b.rest.p.y, b.wreck.p.y, drop), lerp(b.rest.p.z, b.wreck.p.z, e));
    _qa.slerpQuaternions(b.rest.q, b.wreck.q, Math.pow(u, 1.25));
    if (u > 0 && u < 1 && b.tumble > 0) {
      const w = Math.sin(Math.PI * u) * b.tumble * Math.sin(u * 9 + b.seed * 3);
      _eu.set(w * 0.6, 0, w, 'YXZ');
      _qa.multiply(_qb.setFromEuler(_eu));
    }
    if (u <= 0 && ts > 0 && b.bounce > 0) _p.y += 0.05 * Math.sin(ts * 57 + b.seed * 5) * Math.min(1, ts * 3); // rivets groan before it lets go
    if (u >= 1 && tImp > 0 && b.bounce > 0) _p.y += b.bounce * 0.5 * Math.exp(-1.5 * tImp) * Math.sin(7 * tImp);
    b.m.compose(_p, _qa, ONE);
  };

  const batchList: Array<{ key: PartKey; mesh: THREE.BatchedMesh }> = [];
  for (const key of PART_KEYS) {
    const mesh = batches.get(key);
    if (mesh) batchList.push({ key, mesh });
  }
  const writeBatches = (): void => {
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]!;
      for (let k = 0; k < batchList.length; k++) {
        const id = b.ids[batchList[k]!.key];
        if (id !== undefined) batchList[k]!.mesh.setMatrixAt(id, b.m);
      }
    }
  };

  const updateCables = (ts: number, D: number): void => {
    const ce = smooth01((ts - 0.1 * D) / (0.72 * D));
    for (let c = 0; c < 2; c++) {
      const phi = c * 1.7;
      for (let i = 0; i < SIDE_N; i++) {
        for (let k = 0; k < 3; k++) cableSide[c]![i * 3 + k] = lerp(cableRestSide[c]![i * 3 + k]!, cableWreckSide[c]![i * 3 + k]!, ce);
      }
      for (let i = 0; i < MAIN_N; i++) {
        const t = i / (MAIN_N - 1);
        const whip = ts > 0 ? Math.sin(Math.PI * t) * Math.exp(-0.5 * Math.max(0, ts - 0.1 * D)) * Math.sin(5.4 * ts + t * 7 + phi) : 0;
        const amp = ts > 0.1 * D ? 1 : 0;
        for (let k = 0; k < 3; k++) cableMain[c]![i * 3 + k] = lerp(cableRestMain[c]![i * 3 + k]!, cableWreckMain[c]![i * 3 + k]!, ce);
        cableMain[c]![i * 3 + 1]! += whip * 1.7 * amp * (1 - 0.4 * ce);
        cableMain[c]![i * 3 + 2]! += whip * 1.9 * amp;
      }
      tubes.set(c * 2, cableSide[c]!, CABLE_R);
      tubes.set(c * 2 + 1, cableMain[c]!, CABLE_R);
    }
    tubes.flush();
  };

  const updateHangers = (ts: number, D: number): void => {
    for (let i = 0; i < hangerList.length; i++) {
      const h = hangerList[i]!;
      // top: point on the current main cable
      const main = cableMain[h.c]!;
      const t = (h.x + BRIDGE.pylonU) / (2 * BRIDGE.pylonU);
      const f = t * (MAIN_N - 1);
      const k0 = Math.min(MAIN_N - 2, Math.floor(f));
      const fr0 = f - k0;
      const tx0 = lerp(main[k0 * 3]!, main[k0 * 3 + 3]!, fr0);
      const ty0 = lerp(main[k0 * 3 + 1]!, main[k0 * 3 + 4]!, fr0);
      const tz0 = lerp(main[k0 * 3 + 2]!, main[k0 * 3 + 5]!, fr0);
      const body = bodies[h.body]!;
      const ss = ts - h.snap * D;
      if (ss < 0 || ts < 0) {
        _v1.set(h.lx, -0.3, h.lz).applyMatrix4(body.m); // still on the deck
      } else {
        const dec = Math.exp(-1.1 * ss);
        const ax = h.rest + h.ax * dec * Math.cos(6.2 * ss + h.ph);
        const az = h.rest * 0.6 + h.az * dec * Math.cos(5.3 * ss + h.ph * 1.3);
        // a snapped hanger is a torn stub: its lower part went with the deck, so nothing dangles into the lanes
        const hl = h.len * 0.55;
        _v1.set(Math.sin(ax) * hl, -Math.cos(ax) * Math.cos(az) * hl, Math.sin(az) * hl).add(_v2.set(tx0, ty0, tz0));
      }
      _v2.set(tx0, ty0, tz0);
      // box from top (v2) to bottom (v1)
      const dir = _p.subVectors(_v1, _v2);
      const len = Math.max(0.05, dir.length());
      hq.setFromUnitVectors(UP, dir.multiplyScalar(1 / len));
      _v1.add(_v2).multiplyScalar(0.5);
      hs.set(0.11, len, 0.11);
      hangerM.compose(_v1, hq, hs);
      hangers.setMatrixAt(i, hangerM);
    }
    hangers.instanceMatrix.needsUpdate = true;
  };

  const part: DynamicPart = {
    update(_dt, _time, _camera, world: WorldState | null): void {
      // ── read the catastrophe ──
      let m: 0 | 1 | 2 = 0;
      let tau = 0;
      let ts = -1;
      let tImp = -1;
      let D = baseFall;
      if (world) {
        let c: CatastropheRuntime | undefined = catIndex >= 0 ? world.catastrophes[catIndex] : undefined;
        if (!c || c.id !== BRIDGE.catastropheId) {
          c = undefined;
          for (let n = 0; n < world.catastrophes.length; n++) {
            if (world.catastrophes[n]!.id === BRIDGE.catastropheId) { c = world.catastrophes[n]; catIndex = n; break; }
          }
        }
        if (c && c.phase !== 0) {
          const d = c.impactAt - c.triggeredAt;
          D = d > 0.2 ? d : baseFall;
          if (c.phase === 1) {
            m = 1;
            ts = world.time - c.triggeredAt;
            tau = clamp01(ts / D);
          } else {
            m = 2;
            tImp = Math.max(0, world.time - c.impactAt);
            ts = tImp + D;
            tau = 1;
          }
        }
      }
      mode = m;
      const active = m === 1 || (m === 2 && tImp < SETTLE);
      const key = m + (active ? 10 : 0);
      if (active || key !== lastKey) {
        lastKey = key;
        for (let i = 0; i < bodies.length; i++) evalBody(bodies[i]!, tau, ts, tImp);
        writeBatches();
        updateCables(ts, D);
        updateHangers(ts, D);
      }
      // ── visibility and effect gates ──
      const intact = m === 0;
      flaresGroup.visible = m === 0 || (m === 1 && tau < 0.14);
      sparkMesh.visible = m !== 2;
      sparkGate.value = intact ? 1 : m === 1 ? 1 - smooth01(tau / 0.06) : 0;
      glowMesh.visible = m !== 2;
      glowGate.value = intact ? 1 : m === 1 ? 1 - smooth01(tau / 0.12) : 0;
      lightState.flare = intact ? 1 : m === 1 ? 1 - smooth01(tau / 0.2) : 0;
      lightState.arc = intact ? 1 : m === 1 ? 1 - smooth01(tau / 0.04) : 0;
      lightState.burn = m === 2 ? smooth01(tImp / 0.6) : 0;
      for (let i = 0; i < burn.length; i++) burn[i]!.visible = m === 2;
      const splashing = m === 2 && tImp < SPLASH_T;
      column.visible = splashing;
      ring.visible = splashing;
      sprayMesh.visible = splashing;
      if (splashing) {
        const t = tImp;
        splash.since.value = t;
        const rise = t < 1.3 ? 1 - Math.pow(1 - t / 1.3, 3) : 1 - 0.62 * smooth01((t - 1.3) / 5.5);
        column.scale.set(0.5 + 0.5 * rise, Math.max(0.01, rise), 0.5 + 0.5 * rise);
        splash.life.value = smooth01(t / 0.12) * (1 - smooth01((t - 3.2) / 4.2));
        const rr = 7 + 15 * t;
        ring.scale.set(Math.min(rr, fr.halfWidth - 0.6), 1, rr);
        spraySince.value = t;
        sprayGate.value = 1;
        mist.density = 0.95 * smooth01(t / 0.4) * (1 - smooth01((t - 4) / 4)) + 0.2;
        mist2.density = mist.density * 0.8;
      } else {
        splash.life.value = 0;
        sprayGate.value = 0;
        mist.density = m === 2 ? 0.2 : 0;
        mist2.density = m === 2 ? 0.16 : 0;
      }
    },
    dispose(): void {
      for (const o of owned) o.dispose();
      owned.length = 0;
      for (const mesh of [...burn]) mesh.removeFromParent();
      flaresGroup.removeFromParent();
      root.removeFromParent();
    },
  };
  // initial pose (intact)
  for (const b of bodies) evalBody(b, 0, -1, -1);
  writeBatches();
  updateCables(-1, baseFall);
  updateHangers(-1, baseFall);
  ctx.addDynamic(part);

  return {
    bodies: bodies.map((b) => ({ name: b.name, wreck: b.wreck.p.clone(), wreckQuat: b.wreck.q.clone(), rest: b.rest.p.clone(), bounds: b.bounds.clone() })),
    frame: { x: fr.cx, y: fr.cy, z: fr.cz, yaw: fr.yaw },
    deckEnds: { left: xl, right: xr },
    readMode: () => mode,
    readBody(name, out) {
      const b = bodies.find((x) => x.name === name);
      if (!b) return false;
      out.copy(b.m);
      return true;
    },
  };
}
