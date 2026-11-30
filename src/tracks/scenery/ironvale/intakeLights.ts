/**
 * Intake lighting: caged sodium lamps on the ribs (registered pool lights with flicker variance), rotating crimson
 * junction beacons (instanced additive cones + housings + pulsing lights), and soft light-spill pools on the water.
 * Pools and beacon cones are batched: one draw per pool colour, one instanced mesh for every beam.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import { aimSpot } from '../kit/types'; // sector:lights
import type { Env, Own } from './intakeKit';
import { TF } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import { AMBER, CRIMSON } from './intakeDecals';
import type { Decals } from './intakeDecals';
import type { Run } from './intakePlan';

// ───────────────────────────── spill pools ─────────────────────────────

type PoolKind = 'amber' | 'crimson' | 'cyan';
const POOL_RGB: Record<PoolKind, [number, number, number]> = {
  amber: [1.0, 0.43, 0.06], crimson: [1.0, 0.04, 0.07], cyan: [0.0, 0.6, 0.7],
};

/** Soft additive discs lying on the water, merged into ONE mesh (colour per vertex). */
export class Pools {
  private readonly list: number[] = [];
  count = 0;
  add(kind: PoolKind, x: number, y: number, z: number, radius: number): void {
    const c = POOL_RGB[kind];
    // alarm beacons sweep a pair of wedges round their pool; lamps keep a soft static falloff
    this.list.push(x, y, z, radius, c[0], c[1], c[2], kind === 'crimson' ? 0.9 : 0, (x * 1.7 + z * 0.9) % 6.28);
    this.count++;
  }

  finish(ctx: BuildContext, own: Own, mats: IntakeMats): void {
    const n = this.count;
    if (n === 0) return;
    const seg = Math.max(8, Math.round(14 * ctx.q.detail));
    const l = this.list;
    const pos = new Float32Array(n * (seg + 1) * 3);
    const uvs = new Float32Array(n * (seg + 1) * 2);
    const col = new Float32Array(n * (seg + 1) * 3);
    const mode = new Float32Array(n * (seg + 1) * 2);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const base = i * (seg + 1);
      const x = l[i * 9]!; const y = l[i * 9 + 1]!; const z = l[i * 9 + 2]!; const r = l[i * 9 + 3]!;
      for (let k = 0; k <= seg; k++) {
        const v = base + k;
        if (k === 0) { pos.set([x, y, z], v * 3); uvs.set([0.5, 0.5], v * 2); } else {
          const a = ((k - 1) / seg) * Math.PI * 2;
          pos.set([x + Math.cos(a) * r, y, z + Math.sin(a) * r], v * 3);
          uvs.set([0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5], v * 2);
          idx.push(base, base + 1 + (k % seg), v);
        }
        col.set([l[i * 9 + 4]!, l[i * 9 + 5]!, l[i * 9 + 6]!], v * 3);
        mode.set([l[i * 9 + 7]!, l[i * 9 + 8]!], v * 2);
      }
    }
    const geo = own.geo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aMode', new THREE.BufferAttribute(mode, 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mats.pool);
    mesh.name = 'intake:pools';
    mesh.renderOrder = 5;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    own.obj(mesh, ctx.root);
  }
}

// ───────────────────────────── beacons ─────────────────────────────

const _m = new THREE.Matrix4();

/** Rotating crimson beacon beams: two opposed additive cones per beacon in ONE instanced mesh. */
export class BeaconRig implements DynamicPart {
  private readonly pos: number[] = [];
  private mesh: THREE.InstancedMesh | null = null;
  private count = 0;
  speed = 2.6;

  add(x: number, y: number, z: number, phase: number): void {
    this.pos.push(x, y, z, phase);
    this.count++;
  }

  finish(ctx: BuildContext, own: Own, mats: IntakeMats): void {
    if (this.count === 0) return;
    // soft additive cone of our own (10 x 4 segments: ~80 triangles per cone), no end caps
    const geo = own.geo(new THREE.CylinderGeometry(2.4, 0.1, 14, ctx.q.detail >= 0.8 ? 10 : 8, 4, true));
    geo.translate(0, 7, 0);
    const mesh = new THREE.InstancedMesh(geo, mats.beam, this.count * 2);
    mesh.name = 'intake:beacons';
    mesh.renderOrder = 4;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.mesh = mesh;
    own.obj(mesh, ctx.root);
    this.update(0, 0);
  }

  update(_dt: number, time: number): void {
    const mesh = this.mesh;
    if (!mesh) return;
    for (let i = 0; i < this.count; i++) {
      const a = time * this.speed + this.pos[i * 4 + 3]!;
      for (let k = 0; k < 2; k++) {
        xf(this.pos[i * 4]!, this.pos[i * 4 + 1]!, this.pos[i * 4 + 2]!, 1, 1, 1, a + k * Math.PI, 0, -Math.PI / 2, _m);
        mesh.setMatrixAt(i * 2 + k, _m);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void { /* the mesh is owned by Own (instance buffers); the fx cache owns the beam geometry and material */ }
}

// ───────────────────────────── lamps and beacons on the ribs ─────────────────────────────

export interface LightRefs { lamps: number; beacons: number }

/** Depth of the rib face at the wall (m), matching intakeVault's taper at |u| = hw. */
const wallDepth = (main: boolean): number => (main ? 1.9 * 1.38 : 1.05 * 1.25);

export function buildRibLights(
  env: Env, run: Run, pools: Pools, rig: BeaconRig, decals: Decals,
): LightRefs {
  const ctx = env.ctx;
  const fm = new TF(ctx);
  const carbon = env.g('carbon');
  const steel = env.g('paintedSteel');
  const glow = env.e('#ff9b26', 3.6);
  const crim = env.e('#ff1a2b', 5);
  const refs: LightRefs = { lamps: 0, beacons: 0 };
  const dens = ctx.q.density;
  run.ribs.forEach((s, k) => {
    fm.set(s);
    const hw = fm.hw;
    const main = run.main[k] === true;
    const D = wallDepth(main);
    // sodium lamp on every second rib, alternating sides
    if (k % 2 === 0 && (dens >= 0.7 || (dens >= 0.4 ? k % 4 === 0 : k % 8 === 0))) {
      const side = (k / 2) % 2 === 0 ? -1 : 1;
      const lu = side * (hw - D - 1.0);
      const lh = 10.9;
      steel.box(fm.m(side * (hw - D - 0.5), lh + 0.1, 0, 1.0, 0.14, 0.2));
      steel.cyl(fm.m(lu, lh + 0.42, 0), 0.62, 0.2, 0.38, 8, 'top');
      carbon.cyl(fm.m(lu, lh - 0.56, 0), 0.4, 0.4, 0.1, 8, 'both');
      glow.cyl(fm.m(lu, lh - 0.45, 0), 0.26, 0.26, 0.88, 8, 'none');
      for (let q = 0; q < 3; q++) {
        const a = (q / 3) * Math.PI * 2 + 0.4;
        carbon.box(fm.m(lu + Math.cos(a) * 0.36, lh - 0.06, Math.sin(a) * 0.36, 0.05, 0.95, 0.05));
      }
      const p = fm.p(lu, lh, 0);
      const ph = (k * 1.37) % 6.28;
      const aim = fm.p(lu * 0.5, 0, 3); // sector:lights: the lamp swings its cone in over the lane (floor to mid-channel)
      ctx.lights.add({
        x: p[0], y: p[1], z: p[2], color: '#ff9b26', intensity: 760, distance: 46,
        spot: aimSpot(p[0], p[1], p[2], aim[0], aim[1], aim[2], 0.72, 0.5), volumetric: 0.7, // sector:lights
        pulse: (t) => (0.9 + 0.1 * Math.sin(t * 2.3 + ph)) * (Math.sin(t * 0.41 + ph * 3.1) > 0.992 ? 0.3 : 1),
      });
      pools.add('amber', fm.wx(lu * 0.82), fm.y + 0.2, fm.wz(lu * 0.82), 6);
      decals.ribbon(fm.wx(lu * 0.92, -5.5), fm.wz(lu * 0.92, -5.5), fm.wx(lu * 0.92, 5.5), fm.wz(lu * 0.92, 5.5), fm.y + 0.06, 0.5, AMBER, 1);
      refs.lamps++;
    }
    // crimson junction beacons on the main ribs
    if (main && (dens >= 0.7 || (k - 1) % 8 === 0)) {
      const side = ((k - 1) / 4) % 2 === 0 ? 1 : -1;
      const bu = side * (hw - D - 0.45);
      const bh = 8.4;
      carbon.box(fm.m(bu + side * 0.2, bh, 0, 0.5, 0.3, 0.6));
      crim.sphere(fm.m(bu, bh + 0.42, 0, 0.3, 0.3, 0.3), 8, 5);
      carbon.cyl(fm.m(bu, bh + 0.72, 0), 0.38, 0.38, 0.06, 8, 'top');
      const p = fm.p(bu, bh + 0.42, 0);
      rig.add(p[0], p[1], p[2], k * 0.9);
      const ph = k * 0.9;
      ctx.lights.add({
        x: p[0], y: p[1], z: p[2], color: '#ff1a2b', intensity: 900, distance: 55, volumetric: 0.6, // sector:lights
        pulse: (t) => 0.22 + 0.78 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.6 + ph), 2),
      });
      pools.add('crimson', fm.wx(bu * 0.85), fm.y + 0.2, fm.wz(bu * 0.85), 4.5);
      decals.ribbon(fm.wx(bu * 0.9, -4), fm.wz(bu * 0.9, -4), fm.wx(bu * 0.9, 4), fm.wz(bu * 0.9, 4), fm.y + 0.06, 0.36, CRIMSON, 1);
      refs.beacons++;
    }
  });
  return refs;
}

