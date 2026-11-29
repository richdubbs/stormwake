/**
 * Ironvale reservoir: the 80 m shipyard gantry cranes ("gantry graveyard") that stand on the quays beside the channels,
 * plus the hoist system (trolleys, hoist cables and hook blocks) that animates them.
 *
 * A crane is a Goliath portal: four lattice legs on rail bogies, a long box-lattice bridge girder with cantilever ends,
 * an under-slung trolley running on the girder, an operator cabin, machinery houses, platforms, ladders, cable
 * festoons and aviation lights. Variants: working, abandoned (leaning, parked, glass gone) and collapsed (girder
 * snapped and drooping, a leg lying on the deck). Lattice faces are alpha-tested panels (see reservoirKit); the
 * trolleys, cables and hook blocks of ALL cranes are three InstancedMeshes driven by one DynamicPart.
 *
 * Local crane frame: origin = deck centre, local -Z = along the channel (track direction), +X = to the right of
 * travel. Legs stand at z = +-30 m, x = +-9.5 m (base) leaning in to +-6.2 m at the girder.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import { LFrame } from '../dynamic/propGeo';
import { Rig, TAU, lerp, tube, latticeBeam, type LatticeBatch } from './reservoirKit';

export interface LatticeSet {
  rust: LatticeBatch;
  yellow: LatticeBatch;
  grey: LatticeBatch;
}

export type CraneVariant = 'working' | 'abandoned' | 'collapsed';

export interface CraneSpec {
  x: number; y: number; z: number;
  yaw: number;
  /** +1 when the crane stands on the right bank (the channel is to its -X), -1 on the left bank. */
  side: 1 | -1;
  /** Half distance between the portal legs along the channel (m); 30 for a full 80 m Goliath. */
  lz: number;
  variant: CraneVariant;
  paint: 'rust' | 'yellow';
  seed: number;
}

// ───────────────────────────── hoist system (instanced, animated) ─────────────────────────────

export interface HoistSpec {
  /** World position of the cable pivot (underside of the trolley) at the middle of its travel. */
  px: number; py: number; pz: number;
  /** Unit world direction of the trolley's travel and the half amplitude of the creep (m). */
  tx: number; tz: number; travel: number;
  /** Pivot -> block centre distance (m). */
  length: number;
  /** Sway amplitude of the hook block in metres (<= 1 for the crimson-core hook). */
  swing: number;
  phase: number;
  yaw: number;
  blockScale: number;
  /** Draw the under-slung trolley unit (the hook-crane's fixed jib tip has none). */
  trolley: boolean;
  /** 0 = frozen (abandoned / collapsed). */
  alive: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

function trolleyGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  // origin = cable pivot (underside); body above it
  g.box(xf(0, 0.95, 0, 4.2, 1.5, 4.8));
  g.box(xf(0, 1.85, 0, 4.9, 0.3, 5.4));
  g.box(xf(0, 0.2, 0, 3.0, 0.35, 3.8));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.box(xf(sx * 2.5, 1.75, sz * 1.9, 0.5, 0.7, 0.8));
  g.cyl(xf(0, 1.0, 0, 1, 1, 1, 0, 0, Math.PI / 2), 0.55, 0.55, 3.6, 10, 'both');
  g.cyl(xf(-1.9, 0.6, 0, 1, 1, 1, 0, Math.PI / 2, 0), 0.34, 0.34, 0.7, 8, 'both');
  g.box(xf(0, 1.2, 2.55, 1.2, 0.9, 0.4));
  return g.build(false);
}

function cableGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  // two parts of line hanging along -Y from the pivot (unit length, scaled per instance)
  for (const sx of [-0.4, 0.4]) g.box(xf(sx, -0.5, 0, 0.07, 1, 0.07));
  return g.build(false);
}

function blockGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  // origin = cable attachment at the top of the block; the block hangs below
  g.box(xf(0, -0.35, 0, 1.5, 0.7, 0.9));
  for (const sz of [-1, 1]) g.box(xf(0, -1.55, sz * 0.5, 1.3, 1.9, 0.14));
  g.cyl(xf(0, -1.35, 0, 1, 1, 1, 0, 0, Math.PI / 2), 0.52, 0.52, 0.82, 12, 'both');
  g.cyl(xf(0, -2.8, 0), 0.2, 0.17, 0.95, 8, 'both');
  g.torus(xf(0.0, -3.25, 0, 1, 1, 1, 0, 0, Math.PI / 2), 0.5, 0.15, 12, 6, Math.PI * 1.45);
  g.box(xf(0.3, -3.03, 0, 0.14, 0.4, 0.2));
  g.box(xf(0, -2.2, 0, 0.55, 0.45, 1.0));
  return g.build(false);
}

/** Owns the three instanced families (trolleys, cables, hook blocks) for a set of hoists. */
export class HoistSystem {
  private readonly trolleys: THREE.InstancedMesh;
  private readonly cables: THREE.InstancedMesh;
  private readonly blocks: THREE.InstancedMesh;
  private readonly geos: THREE.BufferGeometry[];
  private readonly specs: HoistSpec[] = [];
  private readonly capacity: number;
  private readonly m = new THREE.Matrix4();
  private readonly q1 = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();

  constructor(ctx: BuildContext, capacity: number) {
    this.capacity = Math.max(1, capacity);
    const mats = ctx.materials;
    const mk = (geo: THREE.BufferGeometry, kind: 'rustSteel' | 'carbon' | 'hazard', name: string): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(geo, mats.surface(kind), this.capacity);
      mesh.name = name;
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      ctx.root.add(mesh);
      return mesh;
    };
    const gt = trolleyGeometry();
    const gc = cableGeometry();
    const gb = blockGeometry();
    this.geos = [gt, gc, gb];
    this.trolleys = mk(gt, 'rustSteel', 'reservoir:trolleys');
    this.cables = mk(gc, 'carbon', 'reservoir:hoistCables');
    this.blocks = mk(gb, 'hazard', 'reservoir:hookBlocks');
  }

  get count(): number { return this.specs.length; }
  get meshes(): readonly THREE.InstancedMesh[] { return [this.trolleys, this.cables, this.blocks]; }

  add(spec: HoistSpec): number {
    if (this.specs.length >= this.capacity) throw new Error('HoistSystem capacity exceeded');
    this.specs.push(spec);
    this.trolleys.count = this.cables.count = this.blocks.count = this.specs.length;
    this.pose(this.specs.length - 1, 0);
    return this.specs.length - 1;
  }

  /** Current hook-block position of hoist i (for tests / the core-hook checks). */
  blockPosition(i: number, out: THREE.Vector3): THREE.Vector3 {
    const h = this.specs[i]!;
    this.hang(h, 0, out, this.dir);
    return out;
  }

  private hang(h: HoistSpec, time: number, out: THREE.Vector3, dirOut: THREE.Vector3): void {
    const a = h.swing / h.length;
    const tx = a * h.alive * (Math.sin(0.43 * time + h.phase) + 0.35 * Math.sin(1.07 * time + 2.1 * h.phase));
    const tz = a * h.alive * (Math.sin(0.37 * time + 1.7 * h.phase) + 0.3 * Math.sin(0.93 * time + h.phase * 0.6));
    const k = 1 / 1.35; // keeps the summed pendulum inside +-swing
    dirOut.set(tx * k, -1, tz * k).normalize();
    out.set(
      h.px + h.tx * h.travel * h.alive * Math.sin(0.11 * time + h.phase) + dirOut.x * h.length,
      h.py + dirOut.y * h.length,
      h.pz + h.tz * h.travel * h.alive * Math.sin(0.11 * time + h.phase) + dirOut.z * h.length,
    );
  }

  private pose(i: number, time: number): void {
    const h = this.specs[i]!;
    const creep = h.travel * h.alive * Math.sin(0.11 * time + h.phase);
    const px = h.px + h.tx * creep;
    const pz = h.pz + h.tz * creep;
    this.hang(h, time, this.p, this.dir);
    // block (pointing its top back to the pivot) + slow spin about its own axis
    this.q1.setFromUnitVectors(UP, this.s.copy(this.dir).negate());
    this.q2.setFromAxisAngle(UP, h.yaw + 0.5 * h.alive * Math.sin(0.19 * time + h.phase));
    this.q1.multiply(this.q2);
    this.s.set(h.blockScale, h.blockScale, h.blockScale);
    this.m.compose(this.p, this.q1, this.s);
    this.blocks.setMatrixAt(i, this.m);
    // cable from the pivot to the block top
    const len = Math.max(0.1, Math.hypot(this.p.x - px, this.p.y - h.py, this.p.z - pz) - 0.2);
    this.q1.setFromUnitVectors(DOWN, this.dir);
    this.s.set(1, len, 1);
    this.m.compose(this.p.set(px, h.py, pz), this.q1, this.s);
    this.cables.setMatrixAt(i, this.m);
    // trolley (yawed with the crane)
    this.q2.setFromAxisAngle(UP, h.yaw);
    const sc = h.trolley ? 1 : 0;
    this.s.set(sc, sc, sc);
    this.m.compose(this.p.set(px, h.py, pz), this.q2, this.s);
    this.trolleys.setMatrixAt(i, this.m);
  }

  update(time: number): void {
    for (let i = 0; i < this.specs.length; i++) this.pose(i, time);
    this.trolleys.instanceMatrix.needsUpdate = true;
    this.cables.instanceMatrix.needsUpdate = true;
    this.blocks.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    for (const g of this.geos) g.dispose();
  }
}

/** DynamicPart wrapper (the module owns the lattice meshes separately). */
export function hoistPart(system: HoistSystem, extraDispose: () => void): DynamicPart {
  return {
    update(_dt, time) { system.update(time); },
    dispose() { system.dispose(); extraDispose(); },
  };
}

// ───────────────────────────── the crane ─────────────────────────────

const LX0 = 9.5; // leg centre offset at the base / at the girder
const LX1 = 6.2;
const HW0 = 2.1; // leg half section at the base / top
const HW1 = 1.4;
const Y0 = 1.4;
const Y1 = 66.8;
const GIRDER_Y = 69.8;

const legX = (y: number): number => lerp(LX0, LX1, (y - Y0) / (Y1 - Y0));
const legHW = (y: number): number => lerp(HW0, HW1, (y - Y0) / (Y1 - Y0));

export interface CraneBuild {
  /** Hoist for the animated trolley (null for the collapsed variant). */
  hoist: HoistSpec | null;
  /** World position of the highest warning lamp. */
  lamp: { x: number; y: number; z: number };
  /** Height of the highest point above the deck (m). */
  height: number;
}

export function buildGantryCrane(rig: Rig, lat: LatticeSet, spec: CraneSpec, rnd: () => number): CraneBuild {
  rig.at(spec.x, spec.z);
  const LZ = spec.lz;
  const GIRDER_HALF = LZ + 18;
  const abandoned = spec.variant !== 'working';
  const collapsed = spec.variant === 'collapsed';
  const lean = abandoned ? (rnd() < 0.5 ? -1 : 1) * (0.012 + rnd() * 0.016) : 0;
  const pitchLean = abandoned ? (rnd() - 0.5) * 0.02 : 0;
  const F = new LFrame(spec.x, spec.y, spec.z, spec.yaw, pitchLean, lean);
  const L = spec.paint === 'yellow' ? lat.yellow : lat.rust;
  const rustL = lat.rust;
  const greyL = lat.grey;
  const steel = rig.g('rustSteel');
  const paint = spec.paint === 'yellow' ? rig.g('hazard') : rig.g('rustSteel');
  const dark = rig.g('darkConcrete');
  const conc = rig.g('concrete');
  const glass = rig.g('glass', false);
  const carbon = rig.g('carbon', false);
  const tintLo = (abandoned ? 0.75 : 0.9) + rnd() * 0.15;
  const tintHi = (abandoned ? 1.0 : 1.15) + rnd() * 0.12;
  const member = 0.26;

  // ── rails, ballast, bogies, leg shoes ──
  for (const sx of [-1, 1]) {
    dark.box(F.m(sx * LX0, 0.1, 0, 2.6, 0.2, 2 * LZ + 14));
    steel.box(F.m(sx * LX0, 0.32, 0, 0.3, 0.24, 2 * LZ + 14));
  }
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const bx = sx * LX0;
      const bz = sz * LZ;
      dark.box(F.m(bx, 0.95, bz, 3.6, 1.0, 6.8));
      steel.box(F.m(bx, 0.62, bz - 2.6, 3.2, 0.55, 0.6));
      steel.box(F.m(bx, 0.62, bz + 2.6, 3.2, 0.55, 0.6));
      paint.box(F.m(bx, 2.2, bz, 2 * legHW(Y0) + 0.7, 2.1, 2 * legHW(Y0) + 0.7));
      conc.box(F.m(bx, 3.5, bz, 2 * legHW(Y0) + 1.1, 0.4, 2 * legHW(Y0) + 1.1));
    }
  }

  // ── legs: four tapered lattice columns with real corner chords, platforms and ladders ──
  const legBays = 12;
  const platformsY = [21 + (rnd() - 0.5) * 4, 44 + (rnd() - 0.5) * 4];
  for (const sz of [-1, 1]) {
    if (collapsed && sz > 0) continue;
    for (const sx of [-1, 1]) {
      const zc = sz * LZ;
      const C = (y: number, cx: number, cz: number): [number, number, number] => [sx * legX(y) + cx * legHW(y), y, zc + cz * legHW(y)];
      const tint = { lo: tintLo * (0.85 + rnd() * 0.3), hi: tintHi * (0.85 + rnd() * 0.2), member };
      L.panel(F, C(Y0, -1, 1), C(Y0, 1, 1), C(Y1, 1, 1), C(Y1, -1, 1), 1, legBays, tint);
      L.panel(F, C(Y0, -1, -1), C(Y0, 1, -1), C(Y1, 1, -1), C(Y1, -1, -1), 1, legBays, tint);
      L.panel(F, C(Y0, 1, -1), C(Y0, 1, 1), C(Y1, 1, 1), C(Y1, 1, -1), 1, legBays, tint);
      L.panel(F, C(Y0, -1, -1), C(Y0, -1, 1), C(Y1, -1, 1), C(Y1, -1, -1), 1, legBays, tint);
      for (const cx of [-1, 1]) {
        for (const cz of [-1, 1]) {
          const a = C(Y0, cx, cz);
          const b = C(Y1, cx, cz);
          tube(paint, F.base, a[0], a[1], a[2], b[0], b[1], b[2], 0.3, 0.22, 4, 'none');
        }
      }
      // ladder up the outward face, platforms with rails
      const lxo = sx * (legX(Y0) + HW0 + 0.2);
      greyL.panel(F, [lxo, 3.6, zc - 0.35], [lxo, 3.6, zc + 0.35], [sx * (legX(Y1) + HW1 + 0.2), Y1, zc + 0.35], [sx * (legX(Y1) + HW1 + 0.2), Y1, zc - 0.35], 1, 64, { mode: 1, member: 0.08, lo: 0.7, hi: 0.9 });
      for (let k = 0; k < platformsY.length; k++) {
        if (abandoned && rnd() < 0.3) continue;
        const py = platformsY[k]!;
        const hwp = legHW(py) + 1.3;
        const cxp = sx * legX(py);
        steel.box(F.m(cxp, py, zc, 2 * hwp + 0.4, 0.16, 2 * hwp + 0.4));
        const fh = 1.15;
        const edge = (x0: number, z0: number, x1: number, z1: number): void => {
          greyL.panel(F, [x0, py + 0.1, z0], [x1, py + 0.1, z1], [x1, py + 0.1 + fh, z1], [x0, py + 0.1 + fh, z0], Math.max(4, Math.round(2 * hwp / 0.4)), 3, { mode: 2, member: 0.06, lo: 0.7, hi: 0.9 });
        };
        edge(cxp - hwp, zc - hwp, cxp + hwp, zc - hwp);
        edge(cxp - hwp, zc + hwp, cxp + hwp, zc + hwp);
        edge(cxp - hwp, zc - hwp, cxp - hwp, zc + hwp);
        edge(cxp + hwp, zc - hwp, cxp + hwp, zc + hwp);
      }
    }
    // portal top beam joining the two legs of this end, plus knee braces and mid cross-ties
    const yb = Y1 - 2.2;
    latticeBeam(L, F, [-LX1 + 0.4, yb, sz * LZ], [LX1 - 0.4, yb, sz * LZ], [0, 1, 0], 3.6, 4.4, 3.6, 4.4, 4, { member: 0.3, lo: tintLo, hi: tintHi, chords: paint, chordR: 0.22 });
    for (const y of [24, 47]) {
      const x = legX(y) - legHW(y) * 0.8;
      latticeBeam(rustL, F, [-x, y, sz * LZ], [x, y, sz * LZ], [0, 1, 0], 2.1, 2.4, 2.1, 2.4, 5, { member: 0.22, lo: tintLo * 0.8, hi: tintHi * 0.8, faces: [true, true, false, false] });
    }
    // diagonal knee braces from the legs to the beam
    for (const sx of [-1, 1]) {
      const k0: [number, number, number] = [sx * (legX(50) - legHW(50) * 0.7), 50, sz * LZ];
      const k1: [number, number, number] = [sx * (LX1 * 0.35), yb - 2.2, sz * LZ];
      latticeBeam(rustL, F, k0, k1, [0, 0, 1], 1.5, 1.6, 1.5, 1.6, 3, { member: 0.2, lo: tintLo * 0.8, hi: tintHi * 0.8 });
    }
  }

  // ── bridge girder with cantilever ends ──
  const zEnd = collapsed ? -4 : GIRDER_HALF;
  const bays = Math.round((zEnd + GIRDER_HALF) / 4.6);
  latticeBeam(L, F, [0, GIRDER_Y, -GIRDER_HALF], [0, GIRDER_Y, zEnd], [0, 1, 0], 5.4, 5.6, 5.4, 5.6, bays, {
    member: 0.3, lo: tintLo, hi: tintHi, chords: paint, chordR: 0.34,
  });
  // walkway, handrails, hazard end caps
  const wz0 = -GIRDER_HALF;
  const wz1 = zEnd;
  const wzc = (wz0 + wz1) / 2;
  const wlen = wz1 - wz0;
  steel.box(F.m(0, GIRDER_Y + 2.9, wzc, 6.2, 0.16, wlen));
  for (const sx of [-1, 1]) {
    greyL.panel(F, [sx * 3.1, GIRDER_Y + 3.0, wz0], [sx * 3.1, GIRDER_Y + 3.0, wz1], [sx * 3.1, GIRDER_Y + 4.2, wz1], [sx * 3.1, GIRDER_Y + 4.2, wz0], Math.round(wlen / 1.4), 3, { mode: 2, member: 0.06, lo: 0.7, hi: 0.9 });
  }
  paint.box(F.m(0, GIRDER_Y, wz0 - 0.25, 5.9, 6.0, 0.5));
  // under-slung trolley rails
  for (const sx of [-1, 1]) steel.box(F.m(sx * 1.1, GIRDER_Y - 2.95, wzc + (collapsed ? 0 : 0), 0.3, 0.22, wlen));

  // collapsed: the outer half of the girder hinges down; a leg lies across the deck
  if (collapsed) {
    const Fh = new LFrame();
    Fh.base.copy(F.m(0, GIRDER_Y, -4, 1, 1, 1, 0, 0.62, 0.1));
    latticeBeam(L, Fh, [0, 0, 0], [0, 0, 46], [0, 1, 0], 5.4, 5.6, 5.0, 5.2, 10, { member: 0.3, lo: tintLo * 0.7, hi: tintHi * 0.8, chords: paint, chordR: 0.3 });
    steel.box(Fh.m(0, 2.9, 23, 6.0, 0.16, 46, 0, 0, 0));
    // torn end of the intact girder
    for (let k = 0; k < 5; k++) tube(steel, F.base, (k - 2) * 1.2, GIRDER_Y - 2.6, -4, (k - 2) * 1.3 + rnd() - 0.5, GIRDER_Y + (rnd() - 0.5) * 3, 1.5 + rnd() * 2.5, 0.13, 0.1, 4, 'none');
    // fallen leg
    const fl = new LFrame();
    fl.base.copy(F.m(-4, 0.6, LZ + 1, 1, 1, 1, 0.45, 0, 0.08));
    latticeBeam(L, fl, [0, 1.2, 0], [0, 2.0, 38], [0, 1, 0], 3.2, 3.2, 2.4, 2.4, 7, { member: 0.26, lo: tintLo * 0.6, hi: tintHi * 0.8, chords: paint, chordR: 0.24 });
  }

  // ── machinery house, counterweight, operator cabin ──
  const mz = -(GIRDER_HALF - 12);
  paint.box(F.m(0, GIRDER_Y + 5.4, mz, 5.8, 4.6, 9.4));
  steel.box(F.m(0, GIRDER_Y + 8.0, mz, 6.3, 0.35, 9.9));
  for (let k = 0; k < 4; k++) dark.box(F.m(2.95, GIRDER_Y + 5.4, mz - 3.3 + k * 2.2, 0.08, 2.4, 1.0));
  tube(steel, F.base, -1.6, GIRDER_Y + 8.1, mz + 2.5, -1.6, GIRDER_Y + 12.4, mz + 2.5, 0.38, 0.3, 8, 'top');
  if (!collapsed) {
    conc.box(F.m(0, GIRDER_Y + 4.6, GIRDER_HALF - 7, 5.4, 3.4, 5.6));
    conc.box(F.m(0, GIRDER_Y + 6.9, GIRDER_HALF - 6.6, 4.6, 1.3, 4.6));
    paint.box(F.m(0, GIRDER_Y + 3.4, GIRDER_HALF - 7, 5.6, 0.8, 5.8));
  }
  const cabZ = Math.min(12, LZ * 0.4) + (rnd() - 0.5) * 6;
  const cabX = spec.side * 3.9;
  const cy = GIRDER_Y - 2.8 - 3.4;
  {
    paint.box(F.m(cabX, cy + 1.7, cabZ, 3.2, 3.4, 4.6));
    steel.box(F.m(cabX, cy + 3.5, cabZ, 3.6, 0.28, 5.0));
    if (!abandoned) {
      glass.box(F.m(cabX, cy + 1.9, cabZ + 2.32, 2.7, 1.7, 0.08));
      rig.e('#ffb23a', 3).box(F.m(cabX, cy + 1.9, cabZ + 2.38, 1.5, 0.8, 0.04));
      glass.box(F.m(cabX - spec.side * 1.62, cy + 1.9, cabZ, 0.08, 1.7, 3.8));
      glass.box(F.m(cabX + spec.side * 1.62, cy + 1.9, cabZ, 0.08, 1.7, 3.8));
    } else {
      carbon.box(F.m(cabX, cy + 1.9, cabZ + 2.32, 2.7, 1.7, 0.08));
      for (let k = 0; k < 3; k++) carbon.box(F.m(cabX - spec.side * 1.62, cy + 1.9, cabZ - 1.3 + k * 1.3, 0.08, 1.5, 1.0));
    }
    for (const sz of [-1, 1]) tube(steel, F.base, cabX, cy + 3.6, cabZ + sz * 2.0, cabX * 0.6, GIRDER_Y - 2.7, cabZ + sz * 2.0, 0.12, 0.12, 4, 'none');
    greyL.panel(F, [cabX - 0.4, cy + 0.1, cabZ + 2.45], [cabX + 0.4, cy + 0.1, cabZ + 2.45], [cabX + 0.4, GIRDER_Y + 2.9, cabZ + 2.45], [cabX - 0.4, GIRDER_Y + 2.9, cabZ + 2.45], 1, 14, { mode: 1, member: 0.08 });
  }

  // ── cable runs: festoon along the girder, a riser down one leg, drooping slack ──
  const cableZ0 = mz + 6;
  const loops = Math.max(3, Math.floor((GIRDER_HALF - 12 + (GIRDER_HALF - 14)) / 6.2));
  for (let k = 0; k < loops; k++) {
    const za = cableZ0 + k * 6.2;
    const zb = za + 5.2;
    const dx = 2.35 * spec.side;
    tube(carbon, F.base, dx, GIRDER_Y - 2.8, za, dx, GIRDER_Y - 4.1, (za + zb) / 2, 0.07, 0.07, 3, 'none');
    tube(carbon, F.base, dx, GIRDER_Y - 4.1, (za + zb) / 2, dx, GIRDER_Y - 2.8, zb, 0.07, 0.07, 3, 'none');
  }
  const riserX = legX(Y1) * -spec.side;
  tube(carbon, F.base, riserX + spec.side * 0.4, Y1 - 1, -LZ, riserX + spec.side * 0.4, 3.0, -LZ, 0.1, 0.1, 4, 'none');
  // warning-light masts on the cantilever ends and the machinery roof
  const lampY = GIRDER_Y + 13.2;
  const lamps: Array<[number, number, number]> = [[-1.6, lampY, mz + 2.5], [0, GIRDER_Y + 7.7, collapsed ? -GIRDER_HALF : GIRDER_HALF - 1], [0, GIRDER_Y + 7.7, -GIRDER_HALF + 1]];
  tube(steel, F.base, 0, GIRDER_Y + 3, -GIRDER_HALF + 1, 0, GIRDER_Y + 7.7, -GIRDER_HALF + 1, 0.1, 0.07, 4, 'none');
  if (!collapsed) tube(steel, F.base, 0, GIRDER_Y + 3, GIRDER_HALF - 1, 0, GIRDER_Y + 7.7, GIRDER_HALF - 1, 0.1, 0.07, 4, 'none');
  const red = rig.e('#ff2a1a', 4.5);
  const wp = new THREE.Vector3();
  for (let i = 0; i < lamps.length; i++) {
    const lp = lamps[i]!;
    if (abandoned && i > 0 && rnd() < 0.7) continue;
    F.point(lp[0], lp[1], lp[2], wp);
    red.box(xf(wp.x, wp.y, wp.z, 0.5, 0.5, 0.5, spec.yaw));
  }
  // anemometer and lightning rod on the highest mast
  tube(steel, F.base, -1.6, lampY, mz + 2.5, -1.6, lampY + 5.5, mz + 2.5, 0.05, 0.02, 3, 'none');
  steel.box(F.m(-1.6, lampY + 0.8, mz + 2.5, 1.4, 0.06, 0.06));
  steel.cyl(F.m(-0.9, lampY + 0.85, mz + 2.5), 0.14, 0.14, 0.2, 6, 'both');
  steel.cyl(F.m(-2.3, lampY + 0.85, mz + 2.5), 0.14, 0.14, 0.2, 6, 'both');

  // hoist: pivot under the girder at the middle of the trolley travel
  const pivotLocal = new THREE.Vector3(0, GIRDER_Y - 3.3, collapsed ? -LZ * 0.8 : -2 + (rnd() - 0.5) * 10);
  const pw = F.point(pivotLocal.x, pivotLocal.y, pivotLocal.z, new THREE.Vector3());
  const hoistLen = 24 + rnd() * 8;
  const lampW = F.point(lamps[0]![0], lamps[0]![1], lamps[0]![2], new THREE.Vector3());
  const hoist: HoistSpec | null = collapsed ? null : {
    px: pw.x, py: pw.y, pz: pw.z,
    tx: -Math.sin(spec.yaw), tz: -Math.cos(spec.yaw),
    travel: abandoned ? 0 : 5 + rnd() * 5, length: hoistLen,
    swing: abandoned ? 0.9 : 0.5 + rnd() * 0.3, phase: rnd() * TAU, yaw: spec.yaw, blockScale: 1.4, trolley: true,
    alive: abandoned ? 0.35 : 1,
  };
  return { hoist, lamp: { x: lampW.x, y: lampW.y, z: lampW.z }, height: lampY + 5.5 };
}
