/**
 * Azure Sea-Arches: drift-line navigation buoys (ONE InstancedMesh, bobbing on the swell) and the sun shafts.
 * Buoys sit at the EDGES of the open lagoon (just outside the channel on both sides) so nothing stands in the racing
 * lane; the two floating jump ramps get a flagged pair of tall spar buoys and a short row of small buoys leading in.
 * Shafts are fx.beam cones aligned with the catalog sun, slicing through the arch openings onto the lagoon.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { DynamicPart } from '../kit/types';
import { SOLARIS_LANDMARKS } from '../../layouts/solaris';
import { TAU, type SeaState } from './seaArchesCommon';
import type { RockSet } from './seaArchesSet';

/** One buoy (local space, water line at y = 0): lathe body, cage ring, mast and a double-sided pennant. */
function buoyGeometry(detail: number): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const seg = Math.max(6, Math.round(8 * detail));
  b.lathe(xf(0, 0, 0), [0.001, -0.85, 0.55, -0.7, 0.98, -0.1, 1.05, 0.35, 0.72, 0.85, 0.36, 1.2, 0.001, 1.28], seg);
  b.cyl(xf(0, 1.2, 0), 0.06, 0.04, 2.7, 4, 'none');
  b.torus(xf(0, 0.55, 0), 0.9, 0.05, seg, 3);
  b.prism(xf(0.0, 3.0, 0.0), [0, 0, 1.35, -0.12, 0.05, -0.62], 0.04);
  const g = b.build(false);
  return g;
}

interface BuoyDef { x: number; z: number; s: number; scale: number; color: number; phase: number }

export function buildBuoys(st: SeaState): void {
  const ctx = st.ctx;
  const rng = ctx.rng('seaArches:buoys');
  const defs: BuoyDef[] = [];
  const PORT = 0xe5412b; const STBD = 0x19b87a; const GOLD = 0xf3c01f; const CYAN = 0x18b9d4;
  const add = (s: number, side: -1 | 1, scale: number, color: number): void => {
    const f = ctx.frame(0, s, 0);
    const u = side * (f.halfWidth + 2.6 + scale * 0.7);
    const x = f.cx + f.rx * u; const z = f.cz + f.rz * u;
    const g = ctx.ground.heightAt(x, z);
    if (g > -4) return; // the left edge hugs the cliff toe in places
    if (st.lane.clearance(x, z) < 1.5) return;
    for (const k of st.keepouts) if (Math.hypot(x - k.x, z - k.z) < k.r * 0.6) return;
    defs.push({ x, z, s, scale, color, phase: rng() * TAU });
  };
  const step = 34 / Math.max(0.6, ctx.q.density ** 0.5);
  for (let s = 1296; s < 2240; s += step) {
    add(s + (rng() - 0.5) * 6, -1, 1, PORT);
    add(s + step * 0.5 + (rng() - 0.5) * 6, 1, 1, STBD);
  }
  // flagged markers and a lead-in line at both floating ramps
  for (const key of ['floatingRampA', 'floatingRampB']) {
    const lm = SOLARIS_LANDMARKS[key];
    if (!lm) continue;
    for (const side of [-1, 1] as const) {
      add(lm.s - 6, side, 1.7, GOLD);
      add(lm.s + 14, side, 1.7, CYAN);
      for (let k = 1; k <= 4; k++) add(lm.s - 6 - k * 9, side, 0.8, side < 0 ? PORT : STBD);
    }
  }
  if (defs.length === 0) return;

  const geo = buoyGeometry(ctx.q.detail);
  const mat = ctx.materials.surface('yachtWhite');
  const mesh = new THREE.InstancedMesh(geo, mat, defs.length);
  mesh.name = 'seaArches:buoys';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  const col = new THREE.Color();
  defs.forEach((d, i) => { col.setHex(d.color); mesh.setColorAt(i, col); });
  mesh.instanceColor!.needsUpdate = true;
  ctx.root.add(mesh);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const swellAt = (s: number): number => (s > 1650 && s < 1950 ? 1 : 0.55); // the 1.45 m swells of the exposed outer bay
  const part: DynamicPart = {
    update(_dt, time) {
      for (let i = 0; i < defs.length; i++) {
        const d = defs[i]!;
        const a = (0.28 + 0.2 * swellAt(d.s)) * d.scale;
        const w = time * 1.15 + d.phase;
        p.set(d.x, 0.1 + a * Math.sin(w) + 0.06 * Math.sin(w * 2.7 + d.phase), d.z);
        e.set(0.1 * Math.sin(w * 0.9 + 1.3), d.phase, 0.12 * Math.sin(w * 0.8), 'YXZ');
        q.setFromEuler(e);
        sc.set(d.scale, d.scale, d.scale);
        m4.compose(p, q, sc);
        mesh.setMatrixAt(i, m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      mesh.dispose();
      geo.dispose();
    },
  };
  part.update(0, 0, null as unknown as THREE.Camera, null);
  ctx.addDynamic(part);
}

/** Sun shafts through the arch openings (gentle, aligned with the catalog sun: they slant down toward the sun's anti-azimuth). */
export function buildShafts(st: SeaState, set: RockSet): void {
  const ctx = st.ctx;
  const sun = st.sun;
  const pick: Array<{ id: string; r: number; k: number }> = [
    { id: 'archB', r: 9, k: 0.34 }, { id: 'giantArch', r: 11, k: 0.22 },
  ];
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3(sun.x, sun.y, sun.z).normalize();
  for (const p of pick) {
    const o = set.openings.find((q) => q.id === p.id);
    if (!o) continue;
    // line through the opening centre toward the sun; its foot lands on the water (or the clifftop) down-sun of the arch
    const tDown = o.y / Math.max(0.2, sun.y);
    const foot = new THREE.Vector3(o.x - sun.x * tDown, 0.4, o.z - sun.z * tDown);
    const g = ctx.ground.heightAt(foot.x, foot.z);
    if (g > 0.4) foot.y = g + 0.2;
    const len = Math.max(60, (o.y - foot.y) / Math.max(0.2, sun.y) + 70);
    const beam = ctx.fx.beam({ radiusBottom: p.r, radiusTop: p.r * 1.25, height: len, color: '#fff1c9', intensity: p.k, flicker: 0.05 });
    beam.position.copy(foot);
    beam.quaternion.setFromUnitVectors(up, dir);
    beam.userData['nonSolid'] = true;
    beam.name = `seaArches:shaft:${p.id}`;
    st.owned.obj(beam, ctx.root);
  }
}

/**
 * Beacon piles at both floating ramps: a bundle of three timber piles driven into the seabed just outside the channel
 * (never in the lane), a braced lantern gallery with a warm emissive lamp (+ a pooled, blinking light) and a big pennant.
 * They frame each ramp so it reads from far up the lagoon. Static, merged into the kit (timber / terracotta / emissive).
 */
export function buildRampBeacons(st: SeaState): void {
  const ctx = st.ctx;
  const rng = ctx.rng('seaArches:beacons');
  const kit = st.kit;
  for (const key of ['floatingRampA', 'floatingRampB']) {
    const lm = SOLARIS_LANDMARKS[key];
    if (!lm) continue;
    for (const side of [-1, 1] as const) {
      for (const ds of [-10, 16]) {
        const f = ctx.frame(0, lm.s + ds, 0);
        const u = side * (f.halfWidth + 4.5);
        const x = f.cx + f.rx * u; const z = f.cz + f.rz * u;
        if (ctx.ground.heightAt(x, z) > -6 || st.lane.clearance(x, z) < 3 || st.cave.inside(x, 5, z, 4)) continue;
        const tm = kit.surface('timber', x, z, false);
        const tc = kit.surface('terracotta', x, z, false);
        const H = 11;
        // three piles leaning together, a cross-brace ring and the lantern gallery
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * TAU + 0.4;
          const bx = x + Math.cos(a) * 0.95; const bz = z + Math.sin(a) * 0.95;
          tm.cyl(xf(bx, -3, bz, 1, 1, 1, Math.atan2(-Math.cos(a), -Math.sin(a)), 0.07, 0), 0.5, 0.36, H + 3, 5, 'none');
        }
        tm.cyl(xf(x, H * 0.45, z), 1.55, 1.55, 0.18, 8, 'both');
        tm.cyl(xf(x, H, z), 1.9, 1.9, 0.3, 8, 'both');
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU;
          tm.box(xf(x + Math.cos(a) * 1.75, H + 0.7, z + Math.sin(a) * 1.75, 0.08, 1.0, 0.08));
        }
        kit.emissive('#ffe3a0', 2.4, x, z).cyl(xf(x, H + 0.3, z), 0.62, 0.62, 1.15, 8, 'both');
        tc.cyl(xf(x, H + 1.5, z), 1.35, 0.06, 1.1, 8, 'bottom');
        tm.cyl(xf(x, H + 2.5, z), 0.05, 0.04, 3.6, 4, 'none');
        const yaw = rng() * TAU;
        tc.prism(xf(x, H + 5.2, z, 1, 1, 1, yaw), [0, 0, 3.0, -0.45, 0.1, -1.7], 0.05);
        const ph = rng() * TAU;
        ctx.lights.add({
          x, y: H + 0.9, z, color: '#ffd28a', intensity: 160, distance: 70,
          pulse: (t) => 0.3 + 0.7 * (Math.sin(t * 2.6 + ph) > 0.2 ? 1 : 0.15),
        });
      }
    }
  }
}
