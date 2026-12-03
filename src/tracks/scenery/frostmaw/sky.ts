/**
 * FROSTMAW FJORD sky: the aurora borealis as WORLD-SPACE ribbons (meshes hanging over the fjord, 1.1 to 2.2 km out and 420 to 900 m
 * up), not a screen effect and not part of the shared sky. Five slow curtains in green, teal and violet, brightest at their lower
 * edge. They drift (the rays slide at 4 m/s along the curtain, a 14 s breath), never pulse faster than the slow waves of
 * kit.auroraMaterial, and are registered as the 'frostmaw:auroraRays' pattern.
 *
 * The aurora is also a WORLD LIGHT: a few weak coloured point sources high over the water (tinting the ice and the water near the
 * boat) and, through the light pool's spot slots, the beams that fall through the cavern's skylights (cavern.ts).
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { PAL, Owned, TAU, auroraMaterial, slowPulse, worldMesh } from './kit';

interface Curtain {
  /** Compass-ish azimuth of the curtain's centre around the course, radians, and its angular span. */
  az: number; span: number;
  radius: number; base: number; height: number; seed: number;
}

export const CURTAINS: readonly Curtain[] = [
  { az: 0.35, span: 1.25, radius: 1500, base: 520, height: 520, seed: 1 },
  { az: 1.75, span: 1.05, radius: 1900, base: 620, height: 600, seed: 2 },
  { az: 2.95, span: 1.3, radius: 1250, base: 430, height: 460, seed: 3 },
  { az: 4.2, span: 1.1, radius: 1700, base: 560, height: 560, seed: 4 },
  { az: 5.45, span: 1.2, radius: 2100, base: 700, height: 640, seed: 5 },
  // fainter, nearer and higher veils lapping over the gaps between the five
  { az: 1.02, span: 0.9, radius: 1650, base: 760, height: 420, seed: 6 },
  { az: 2.38, span: 0.8, radius: 1400, base: 690, height: 330, seed: 7 },
  { az: 3.6, span: 0.95, radius: 2000, base: 480, height: 380, seed: 8 },
  { az: 4.92, span: 0.85, radius: 1380, base: 760, height: 470, seed: 9 },
];

/** Rows up a curtain. */
const ROWS = 7;

function curtainGeometry(c: Curtain, cx: number, cz: number, baseY: number, quality: string): THREE.BufferGeometry {
  // segments along it: the curtains are in every view, so the fainter veils and the middle presets take fewer
  const COLS = c.seed > 5 ? 40 : quality === 'ultra' || quality === 'extreme' ? 72 : 60;
  const pos = new Float32Array(COLS * ROWS * 3);
  const rib = new Float32Array(COLS * ROWS * 3);
  const end = new Float32Array(COLS * ROWS);
  const index: number[] = [];
  let along = 0;
  let px = 0; let pz = 0;
  for (let i = 0; i < COLS; i++) {
    const t = i / (COLS - 1);
    const a = c.az + (t - 0.5) * c.span;
    // the curtain wanders in and out and up and down: a few sines, so it folds like the real thing
    const r = c.radius * (1 + 0.1 * Math.sin(t * TAU * 1.7 + c.seed) + 0.05 * Math.sin(t * TAU * 4.1 + c.seed * 2));
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    if (i > 0) along += Math.hypot(x - px, z - pz);
    px = x; pz = z;
    const lift = 60 * Math.sin(t * TAU * 1.3 + c.seed * 1.7) + 30 * Math.sin(t * TAU * 3.1 + c.seed);
    for (let j = 0; j < ROWS; j++) {
      const v = j / (ROWS - 1);
      const o = (i * ROWS + j) * 3;
      // the lower edge is ragged (a few tens of metres), the top ends where the rays fade
      const rag = 22 * Math.sin(t * TAU * 6.3 + c.seed * 3.1) * (1 - v);
      pos[o] = x;
      pos[o + 1] = baseY + c.base + lift + rag + v * c.height;
      pos[o + 2] = z;
      rib[o] = along;
      rib[o + 1] = v;
      rib[o + 2] = c.seed;
      // both ends of a curtain thin away to nothing; the lapping veils are fainter all along
      const edge = Math.min(1, Math.min(t, 1 - t) / 0.24);
      end[i * ROWS + j] = edge * edge * (3 - 2 * edge) * (c.seed > 5 ? 0.55 : 1);
    }
  }
  for (let i = 0; i + 1 < COLS; i++) {
    for (let j = 0; j + 1 < ROWS; j++) {
      const a = i * ROWS + j;
      const b = a + 1;
      const d = a + ROWS;
      const e = d + 1;
      index.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRib', new THREE.BufferAttribute(rib, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

export const buildFrostmawSky: SceneryModule = (ctx: BuildContext) => {
  const owned = new Owned();
  // centre and base level of the course: the middle of its main-line samples and the low water
  const sm = createTrackSample();
  let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
  for (let s = 0; s < ctx.spline.mainLength; s += 60) {
    ctx.spline.sampleAt(0, s, 0, sm);
    minX = Math.min(minX, sm.cx); maxX = Math.max(maxX, sm.cx);
    minZ = Math.min(minZ, sm.cz); maxZ = Math.max(maxZ, sm.cz);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const mat = owned.own(auroraMaterial(ctx, 1));
  const meshes: THREE.Mesh[] = [];
  for (const c of CURTAINS) {
    if (c.seed > 5 && (ctx.quality === 'low' || ctx.quality === 'medium')) continue;
    const mesh = new THREE.Mesh(owned.own(curtainGeometry(c, cx, cz, 0, ctx.quality)), mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -2;
    worldMesh(ctx, owned, mesh, `frostmaw:aurora${c.seed}`, { ignoreBudget: true });
    meshes.push(mesh);
  }

  // the aurora as world light: six weak sources 50 m over the water, spread around the lap, two colours
  const pts: Array<[number, number]> = [[300, 0], [1000, 1], [1700, 0], [2300, 1], [3300, 0], [4300, 1]];
  for (const [s, k] of pts) {
    ctx.spline.sampleAt(0, s, 0, sm);
    ctx.lights.add({
      x: sm.cx, y: sm.cy + 52, z: sm.cz, color: k === 0 ? PAL.auroraGreen : PAL.auroraViolet,
      intensity: 2600, distance: 210, pulse: slowPulse(0.18, s * 0.01, 0.12), volumetric: 0,
    });
  }

  // a very slow drift of the whole sky: a quarter turn per 40 minutes (no pulse, nothing the eye can catch)
  const part: DynamicPart = {
    update(_dt, time) {
      const yaw = time * 0.0007;
      for (const m of meshes) {
        m.rotation.y = yaw;
        // pivot about the course centre: the geometry is built around (cx, cz), so the position is C - R * C
        m.position.set(cx - (cx * Math.cos(yaw) + cz * Math.sin(yaw)), 0, cz - (-cx * Math.sin(yaw) + cz * Math.cos(yaw)));
        m.updateMatrix();
      }
    },
    dispose() { owned.dispose(); },
  };
  for (const m of meshes) m.matrixAutoUpdate = false;
  ctx.addDynamic(part);
};
