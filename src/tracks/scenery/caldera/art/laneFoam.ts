/**
 * CALDERA ABYSS: broken foam lying ON the water, for every arrow the course paints on it (the jet boosters, the run-up to the leap
 * and the landing lane). A stroke is a soft ragged smear of amber-lit foam with embers caught in it: feathered edges, holes torn in
 * it, drifting toward its leading end. It is laid out in track space and rides the same Gerstner swell the water ribbon is drawn
 * with (the sum of the catalog's waves, evaluated at the rest point that lands under each vertex), so no wave saws it into planks and
 * none leaves it hovering. Wakes, scripted wave events and the GPU-only ripple are not followed: the stroke sits a little proud of
 * the water and is drawn a little toward the eye, which hides them.
 *
 * Nothing pulses: only the foam's own noise drifts.
 */
import * as THREE from 'three/webgpu';
import { Fn, abs, attribute, cameraPosition, clamp, cos, float, fract, length, max, min, mix, mod, modelWorldMatrix, mx_noise_float, positionLocal, positionWorld, sin, smoothstep, uv, vec2, vec3, vec4 } from 'three/tsl';
import { createTrackSample } from '../../../../core/types';
import { buildWaveSet, swellScale } from '../../../../water/AnalyticalWaves';
import { TRACK_BY_ID } from '../../../trackCatalog';
import type { BuildContext } from '../../kit/types';
import { calderaFx, ownedPart, shared, type CalderaFx } from '../fxKit';

type F = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
const TAU = Math.PI * 2;

/**
 * How far the foam stands proud of the swell (m), and how far it is drawn toward the eye to win over the fine ripple: a base (m)
 * and a share of the distance, because the flatter the water is seen the further along the eye's ray a ripple reaches. Moving a
 * vertex along that ray leaves it where it was on the screen.
 */
export const FOAM_LIFT = 0.17;
const EYE_BASE_M = 0.45;
const EYE_PER_M = 0.045;
/** The water shader's clock wraps here (water/WaterSystem.ts): the foam must wrap with it. */
const WATER_WRAP_S = 3600;

export interface FoamStroke {
  branch: number;
  /** The tail and the leading end in track space (metres along the branch, metres across, right positive). */
  s0: number; u0: number; s1: number; u1: number;
  /** Width across the stroke (m); the ragged edge eats into it. */
  wide: number;
  /** Strength of the fire in it (0.4 pale spume .. 1.3 an arrow that must read from far off). */
  heat: number;
}

/** Rows along and columns across: fine enough that the mesh bends with the shortest wave the swell carries. */
export function foamGeometry(ctx: BuildContext, strokes: readonly FoamStroke[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const info: number[] = [];
  const idx: number[] = [];
  const sample = createTrackSample();
  const COLS = 4;
  for (const k of strokes) {
    const ds = k.s1 - k.s0;
    const du = k.u1 - k.u0;
    const len = Math.hypot(ds, du);
    if (!(len > 0.2)) continue;
    const rows = Math.max(3, Math.ceil(len / 0.75));
    const first = pos.length / 3;
    for (let i = 0; i <= rows; i++) {
      const a = i / rows;
      for (let j = 0; j <= COLS; j++) {
        const v = (j / COLS) * 2 - 1;
        let s = k.s0 + ds * a - (du / len) * v * k.wide * 0.5;
        const u = k.u0 + du * a + (ds / len) * v * k.wide * 0.5;
        if (k.branch === 0) s = ((s % ctx.spline.mainLength) + ctx.spline.mainLength) % ctx.spline.mainLength;
        const f = ctx.frame(k.branch, s, u, 0);
        const q = ctx.spline.sampleAt(k.branch, s, u, sample);
        pos.push(f.x, f.y, f.z);
        uvs.push(a * len, v);
        info.push(swellScale(q.waves, q.slope), len, k.heat);
      }
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < COLS; j++) {
        const a = first + i * (COLS + 1) + j;
        idx.push(a, a + 1, a + COLS + 1, a + 1, a + COLS + 2, a + COLS + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aFoam', new THREE.Float32BufferAttribute(info, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  // the swell lifts it: give the culling that room
  if (g.boundingSphere) g.boundingSphere.radius += 3;
  return g;
}

/** The course's swell as the water ribbon draws it: the vertex keeps its x and z and takes the height of the surface there. */
function ridden(t: F): V3 {
  const waves = buildWaveSet(TRACK_BY_ID.caldera.waves);
  const gerstner = (p: V2, scale: F): V3 => {
    let dx = float(0) as unknown as F;
    let dy = float(0) as unknown as F;
    let dz = float(0) as unknown as F;
    for (const w of waves) {
      const theta = p.x.mul(w.k * w.dirX).add(p.y.mul(w.k * w.dirZ)).sub(t.mul(w.omega)).add(w.phase);
      const th = fract(theta.div(TAU)).mul(TAU);
      const amp = scale.mul(w.amplitude);
      const qs = sin(th).mul(amp).mul(w.steepness);
      dx = dx.sub(qs.mul(w.dirX)) as unknown as F;
      dz = dz.sub(qs.mul(w.dirZ)) as unknown as F;
      dy = dy.add(amp.mul(cos(th))) as unknown as F;
    }
    return vec3(dx, dy, dz) as unknown as V3;
  };
  return Fn(() => {
    const scale = attribute('aFoam', 'vec3').x as unknown as F;
    // everything is worked in the world and handed back as an offset, so the mesh may be moved (or re-centred) freely
    const world = modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz.toVar();
    const at = world.xz.toVar();
    const rest = vec2(at).toVar();
    // the same two fixed-point steps as WaterField.swellAt
    const d0 = gerstner(rest as unknown as V2, scale).toVar();
    rest.assign(at.sub(d0.xz));
    const d1 = gerstner(rest as unknown as V2, scale).toVar();
    rest.assign(at.sub(d1.xz));
    const y = world.y.add(gerstner(rest as unknown as V2, scale).y).add(FOAM_LIFT);
    const p = vec3(world.x, y, world.z).toVar();
    const eye = cameraPosition.sub(p).toVar();
    const dist = length(eye);
    const drawn = p.add(eye.div(max(dist, 0.01)).mul(min(dist.mul(EYE_PER_M).add(EYE_BASE_M), dist.mul(0.5))));
    return positionLocal.add(drawn.sub(world));
  })() as unknown as V3;
}

export function createLaneFoamMaterial(fx: CalderaFx): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:laneFoam';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  const t = mod(fx.time as unknown as F, WATER_WRAP_S) as unknown as F;
  m.positionNode = ridden(t);
  const info = attribute('aFoam', 'vec3');
  const len = info.y;
  const heat = info.z;
  const along = uv().x;
  const across = uv().y;
  const wp = positionWorld.xz;
  const clump = mx_noise_float(vec3(wp.x.mul(1.05), wp.y.mul(1.05), t.mul(0.32)));
  const lace = mx_noise_float(vec3(wp.x.mul(3.1).add(7.3), wp.y.mul(3.1), t.mul(0.6)));
  // drawn out along the stroke and sliding toward its leading end
  const streak = mx_noise_float(vec3(across.mul(2.1).add(len.mul(3.7)), along.sub(t.mul(1.5)).mul(0.75), t.mul(0.12)));
  // a ragged feathered edge, a thin trailing tail, a blunt broken head
  const edge = smoothstep(0.24, 1.0, abs(across).add(clump.mul(0.52)).add(lace.mul(0.3))).oneMinus();
  const tail = smoothstep(0.0, 1.0, along.div(len.mul(0.46)).add(lace.mul(0.4)));
  const head = smoothstep(len.sub(0.75), len, along.add(clump.mul(0.6))).oneMinus();
  const shape = edge.mul(tail).mul(head);
  // torn: open water shows between the clots
  const body = smoothstep(-0.24, 0.34, streak.mul(0.82).add(lace.mul(0.62)).add(clump.mul(0.34)).add(abs(across).oneMinus().mul(0.4)).sub(0.2));
  const ember = smoothstep(0.34, 0.58, mx_noise_float(vec3(wp.x.mul(4.4), wp.y.mul(4.4), t.mul(0.75)))).mul(shape);
  const core = smoothstep(0.1, 0.78, abs(across.add(clump.mul(0.34)))).oneMinus().mul(tail).mul(smoothstep(-0.36, 0.3, streak));
  // amber foam with a deeper orange fire along its spine: kept low enough in value that the tone curve cannot bleach it
  let col = mix(vec3(0.56, 0.34, 0.2), vec3(1.5, 0.43, 0.035), core) as unknown as V3;
  col = col.mul(max(float(0.6), heat)) as unknown as V3;
  col = col.add(vec3(1.9, 0.6, 0.05).mul(ember).mul(heat)) as unknown as V3;
  m.colorNode = col;
  m.opacityNode = clamp(shape.mul(body.mul(0.9).add(core.mul(0.16)).add(0.05)).mul(clamp(heat.mul(0.4).add(0.6), 0, 1.1)).add(ember.mul(0.6)), 0, 0.93);
  return m;
}

// ───────────────────────────── churned water ─────────────────────────────

/**
 * A patch of churned water round (s, u): a polar grid in track space riding the swell, its froth thrown outward from the middle and
 * dying away into open water with no edge anywhere (a geyser's foot, a splash pool).
 */
export function boilGeometry(ctx: BuildContext, branch: number, s: number, u: number, inner: number, outer: number, heat: number, RINGS = 12, SEGS = 56): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const info: number[] = [];
  const idx: number[] = [];
  const sample = createTrackSample();
  for (let i = 0; i <= RINGS; i++) {
    const a = i / RINGS;
    const r = inner + (outer - inner) * a;
    for (let j = 0; j <= SEGS; j++) {
      const th = (j / SEGS) * TAU;
      let ss = s + Math.sin(th) * r;
      if (branch === 0) ss = ((ss % ctx.spline.mainLength) + ctx.spline.mainLength) % ctx.spline.mainLength;
      const uu = u + Math.cos(th) * r;
      const f = ctx.frame(branch, ss, uu, 0);
      const q = ctx.spline.sampleAt(branch, ss, uu, sample);
      pos.push(f.x, f.y, f.z);
      uvs.push(a, j / SEGS);
      info.push(swellScale(q.waves, q.slope), outer - inner, heat);
    }
  }
  for (let i = 0; i < RINGS; i++) {
    for (let j = 0; j < SEGS; j++) {
      const v = i * (SEGS + 1) + j;
      idx.push(v, v + SEGS + 1, v + 1, v + 1, v + SEGS + 1, v + SEGS + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aFoam', new THREE.Float32BufferAttribute(info, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  if (g.boundingSphere) g.boundingSphere.radius += 3;
  return g;
}

export function createBoilFoamMaterial(fx: CalderaFx): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:boilFoam';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  const t = mod(fx.time as unknown as F, WATER_WRAP_S) as unknown as F;
  m.positionNode = ridden(t);
  const heat = attribute('aFoam', 'vec3').z;
  const r = uv().x;
  const around = uv().y.mul(TAU);
  const wp = positionWorld.xz;
  // lumps travelling outward: noise read on a cylinder, so the seam never shows
  const roll = mx_noise_float(vec3(cos(around).mul(5.5), sin(around).mul(5.5), r.mul(3.4).sub(t.mul(1.25))));
  const clump = mx_noise_float(vec3(wp.x.mul(0.85), wp.y.mul(0.85), t.mul(0.55)));
  const lace = mx_noise_float(vec3(wp.x.mul(2.7).add(3.1), wp.y.mul(2.7), t.mul(0.95)));
  const reach = smoothstep(0.3, 1.0, r.add(roll.mul(0.34)).add(clump.mul(0.22))).oneMinus();
  const start = smoothstep(0.0, 0.1, r);
  const body = smoothstep(-0.34, 0.55, roll.mul(0.82).add(clump.mul(0.42)).add(lace.mul(0.36)).add(r.oneMinus().mul(0.52)).sub(0.24));
  const white = mix(vec3(1.02, 0.62, 0.38), vec3(0.5, 0.58, 0.62), smoothstep(0.04, 0.46, r.add(lace.mul(0.14))));
  // (a heat over 1 is a splash of melt: the froth glows orange and reddens outward instead of paling)
  const molten = mix(vec3(1.55, 0.5, 0.055), vec3(0.62, 0.17, 0.05), smoothstep(0.06, 0.62, r.add(lace.mul(0.2))));
  const col = mix(white, molten, smoothstep(1.02, 1.14, heat));
  m.colorNode = col.mul(lace.mul(0.22).add(0.94)).mul(clamp(heat, 0.6, 1.05));
  m.opacityNode = clamp(reach.mul(start).mul(body.mul(0.86).add(0.06)), 0, 0.88);
  return m;
}

/** Several churned patches in one geometry (the feet of a row of pours): one draw for them all. */
export function joinFoam(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const info: number[] = [];
  const idx: number[] = [];
  for (const p of parts) {
    const first = pos.length / 3;
    pos.push(...(p.getAttribute('position').array as Float32Array));
    uvs.push(...(p.getAttribute('uv').array as Float32Array));
    info.push(...(p.getAttribute('aFoam').array as Float32Array));
    const i = p.getIndex()!;
    for (let k = 0; k < i.count; k++) idx.push(first + i.getX(k));
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aFoam', new THREE.Float32BufferAttribute(info, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  if (g.boundingSphere) g.boundingSphere.radius += 3;
  return g;
}

/** A churned patch as a mesh of its own, owned by a part of its own. */
export function boilFoam(ctx: BuildContext, name: string, geo: THREE.BufferGeometry, cullDist = 520): THREE.Mesh {
  const fx = calderaFx(ctx);
  const mesh = new THREE.Mesh(geo, shared(fx, 'foam:boil', () => createBoilFoamMaterial(fx)));
  mesh.name = `caldera:${name}`;
  mesh.renderOrder = 5;
  mesh.userData.cullDist = cullDist;
  mesh.userData.noMerge = true;
  ctx.root.add(mesh);
  geo.computeBoundingSphere();
  const ball = geo.boundingSphere!;
  ball.radius += 3;
  ownedPart(ctx, [mesh], [geo], undefined, { x: ball.center.x, y: ball.center.y, z: ball.center.z, radius: ball.radius, cullDist, objects: [mesh] });
  return mesh;
}

/** One mesh of strokes that lie close together (a booster stretch, the run-up, the landing), owned by a part of its own. */
export function laneFoam(ctx: BuildContext, name: string, strokes: readonly FoamStroke[], cullDist = 640): THREE.Mesh | null {
  if (strokes.length === 0) return null;
  const fx = calderaFx(ctx);
  const geo = foamGeometry(ctx, strokes);
  const mesh = new THREE.Mesh(geo, shared(fx, 'foam:lane', () => createLaneFoamMaterial(fx)));
  mesh.name = `caldera:${name}`;
  mesh.renderOrder = 5;
  mesh.userData.cullDist = cullDist;
  // kept as its own mesh: the merged one would lose the room its bounds leave for the swell
  mesh.userData.noMerge = true;
  ctx.root.add(mesh);
  ownedPart(ctx, [mesh], [geo]);
  return mesh;
}
