/**
 * Special effects of the gorge set-piece (TSL node materials, no textures): welding-arc sparks and popping rivets
 * (looping ballistic sprites), the collapse splash (rising foam wall, expanding foam ring, ballistic spray) and a
 * soft glow sprite. Every material is driven by a time uniform (the shared fx clock or the seconds since impact), so the
 * CPU only writes a handful of uniforms / one transform per frame. The caller owns (disposes) geometry and materials.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, clamp, dot, float, fract, length, mix, mx_noise_float, normalView, normalize, positionView, pow,
  renderGroup, smoothstep, step, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { TAU } from './gorgeCommon';

type F1 = THREE.Node<'float'>;
const rev = (hi: number | F1, lo: number | F1, x: F1): F1 => smoothstep(lo, hi, x).oneMinus() as F1;

// ───────────────────────────── sprite fields ─────────────────────────────

export interface SpriteSeed {
  /** Origin in the mesh's local space. */
  x: number; y: number; z: number;
  /** Initial velocity (m/s). */
  vx: number; vy: number; vz: number;
  /** Sprite size (m), loop period / lifetime (s), phase (0..1 for loops, delay in s for one-shots), tint 0..1. */
  size: number; life: number; phase: number; tint: number;
}

/** Merged camera-facing quads; per-vertex attributes aOrg (vec3), aVel (vec3), aInfo (size, life, phase, tint). */
export function buildSpriteGeometry(seeds: readonly SpriteSeed[]): THREE.BufferGeometry {
  const n = seeds.length;
  const pos = new Float32Array(n * 4 * 3);
  const uvs = new Float32Array(n * 4 * 2);
  const org = new Float32Array(n * 4 * 3);
  const vel = new Float32Array(n * 4 * 3);
  const info = new Float32Array(n * 4 * 4);
  const idx = new Uint16Array(n * 6);
  const cx = [-0.5, 0.5, 0.5, -0.5];
  const cy = [-0.5, -0.5, 0.5, 0.5];
  for (let i = 0; i < n; i++) {
    const s = seeds[i]!;
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      pos[v * 3] = cx[k]!; pos[v * 3 + 1] = cy[k]!; pos[v * 3 + 2] = 0;
      uvs[v * 2] = cx[k]! + 0.5; uvs[v * 2 + 1] = cy[k]! + 0.5;
      org[v * 3] = s.x; org[v * 3 + 1] = s.y; org[v * 3 + 2] = s.z;
      vel[v * 3] = s.vx; vel[v * 3 + 1] = s.vy; vel[v * 3 + 2] = s.vz;
      info[v * 4] = s.size; info[v * 4 + 1] = s.life; info[v * 4 + 2] = s.phase; info[v * 4 + 3] = s.tint;
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setAttribute('aOrg', new THREE.BufferAttribute(org, 3));
  g.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-1e5, -1e5, -1e5), new THREE.Vector3(1e5, 1e5, 1e5));
  return g;
}

/**
 * Looping welding sparks / flying rivets. Each sprite repeats every `life` seconds (phase-shifted): it leaves its origin
 * with a velocity, falls under gravity, cools from blue-white through orange and dies at the water (local y = waterY).
 * `clock` is the shared fx time uniform. `gate` (0..1) fades the whole field (phase changes).
 */
export function createSparkMaterial(clock: { value: number }, gate: { value: number }, waterY: number): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'gorge:sparks';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = clock as unknown as F1;
  const life = info.y;
  const age = fract(t.div(life).add(info.z)).mul(life).toVarying('sparkAge');
  const pos = org.add(vel.mul(age)).add(vec3(0, -4.9, 0).mul(age.mul(age)));
  m.positionNode = pos;
  const k = age.div(life);
  m.scaleNode = vec2(info.x.mul(float(1).sub(k.mul(0.55))));
  const d = length(uv().sub(0.5));
  const disc = rev(0.5, 0.0, d).mul(0.9).add(rev(0.18, 0.0, d).mul(1.6));
  const alive = step(waterY, pos.y);
  const hot = vec3(0.75, 0.9, 1.3);
  const warm = vec3(1.4, 0.62, 0.14);
  const col = mix(hot, warm, smoothstep(0.0, 0.9, age).mul(float(1).sub(info.w.mul(0.7))));
  m.colorNode = col.mul(float(2.4).add(info.w.mul(1.6)));
  m.opacityNode = disc.mul(alive).mul(rev(1.0, 0.55, k)).mul(gate as unknown as F1);
  return m;
}

/**
 * One-shot ballistic spray: sprite i appears `phase` seconds after impact, lives `life` seconds, flies on its
 * velocity under gravity with a little drag. `since` = seconds since the splashdown (CPU-written uniform).
 */
export function createSprayMaterial(since: { value: number }, gate: { value: number }): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'gorge:spray';
  m.transparent = true;
  m.depthWrite = false;
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = since as unknown as F1;
  const age = clamp(t.sub(info.z), 0, info.y).toVarying('sprayAge');
  const drag = float(1).sub(age.mul(0.06));
  const pos = org.add(vel.mul(age).mul(drag)).add(vec3(0, -4.9, 0).mul(age.mul(age)));
  m.positionNode = pos;
  const k = age.div(info.y);
  m.scaleNode = vec2(info.x.mul(float(0.5).add(k.mul(1.1))));
  const d = length(uv().sub(0.5));
  const soft = rev(0.5, 0.05, d);
  const appear = step(0.001, t.sub(info.z));
  m.colorNode = mix(vec3(0.82, 0.92, 0.98), vec3(1.0, 1.0, 1.0), info.w);
  m.opacityNode = soft.mul(appear).mul(rev(1.0, 0.45, k)).mul(0.62).mul(gate as unknown as F1);
  return m;
}

/**
 * Large soft additive glows (flare halos, arc flash) in one batch: tint 0 = colour A, tint 1 = colour B (HDR gains).
 * Flickers off the shared clock; `gate` (0..1) fades the whole field.
 */
export function createGlowMaterial(
  clock: { value: number }, gate: { value: number }, colorA: string, gainA: number, colorB: string, gainB: number,
): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'gorge:glow';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  const org = attribute('aOrg', 'vec3');
  const info = attribute('aInfo', 'vec4');
  m.positionNode = org;
  const t = clock as unknown as F1;
  const flick = mx_noise_float(vec3(t.mul(7.3).add(info.z.mul(31.0)), info.z.mul(5.0), t.mul(2.1))).mul(0.5).add(0.78);
  m.scaleNode = vec2(info.x.mul(flick.mul(0.25).add(0.85)));
  const d = length(uv().sub(0.5)).mul(2);
  const a = new THREE.Color(colorA);
  const b = new THREE.Color(colorB);
  m.colorNode = mix(vec3(a.r, a.g, a.b).mul(gainA), vec3(b.r, b.g, b.b).mul(gainB), info.w);
  m.opacityNode = pow(rev(1.0, 0.0, d), 2.4).mul(flick).mul(gate as unknown as F1);
  return m;
}

// ───────────────────────────── collapse splash ─────────────────────────────

export interface SplashUniforms {
  /** Seconds since the splashdown. */
  since: { value: number };
  /** 0..1 global opacity. */
  life: { value: number };
}

/**
 * The 35 m wall of foaming water: a rough elliptic shell (X along the span, Z along the canyon) that is scaled up by the
 * caller. uv.x = around, uv.y = 0 at the water .. 1 at the crown. The crown is ragged (jets / fingers).
 */
export function buildSplashColumnGeometry(a: number, b: number, height: number, cols: number, rows: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const h = j / rows;
    // crown flares, the base is thick
    const flare = 1 + 0.55 * h * h + 0.18 * Math.sin(h * Math.PI);
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * TAU;
      const nz = Math.sin(th * 7 + h * 5.3) * 0.5 + Math.sin(th * 13 - h * 3.1) * 0.35;
      // ragged crown height: fingers
      const finger = 0.8 + 0.28 * Math.sin(th * 9 + 0.7) + 0.16 * Math.sin(th * 23);
      const rr = flare * (1 + 0.06 * nz);
      pos.push(Math.cos(th) * a * rr, h * height * (j === rows ? finger : 1), Math.sin(th) * b * rr);
      uvs.push(i / cols, h);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = j * (cols + 1) + i;
      idx.push(p, p + cols + 1, p + 1, p + 1, p + cols + 1, p + cols + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export function createSplashColumnMaterial(clock: { value: number }, u: SplashUniforms): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'gorge:splashColumn';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  const h = uv().y;
  const a = uv().x;
  const t = clock as unknown as F1;
  const since = u.since as unknown as F1;
  const rise = since.mul(0.9);
  // vertical streaks (tall, narrow cells) drifting upward, plus finer churn
  const n1 = mx_noise_float(vec3(a.mul(46.0), h.mul(1.7).sub(rise), t.mul(0.3))).mul(0.5).add(0.5);
  const n2 = mx_noise_float(vec3(a.mul(95.0).add(3.0), h.mul(5.0).sub(rise.mul(1.7)), t.mul(0.9))).mul(0.5).add(0.5);
  const n = n1.mul(0.6).add(n2.mul(0.4));
  const foam = smoothstep(0.44, 0.76, n);
  const viewDir = normalize(positionView.negate());
  const facing = abs(dot(normalView, viewDir));
  const rim = pow(float(1).sub(facing), 2.0);
  const crown = rev(1.0, 0.7, h.add(n.sub(0.5).mul(0.4)));
  const foot = smoothstep(0.0, 0.05, h);
  const body = float(0.3).add(foam.mul(0.55)).add(rim.mul(0.35));
  const water = vec3(0.16, 0.34, 0.4);
  m.colorNode = mix(water, vec3(1.05, 1.08, 1.1), foam.mul(0.85).add(h.mul(0.3)).add(rim.mul(0.3)));
  m.opacityNode = clamp(body.mul(crown).mul(foot).mul(u.life as unknown as F1), 0, 0.88);
  return m;
}

/** Flat annulus (unit radius, inner fraction `inner`) for the expanding foam ring; uv.x around, uv.y 0 inner .. 1 outer. */
export function buildRingGeometry(inner: number, cols: number, rows: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const r = inner + ((1 - inner) * j) / rows;
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * TAU;
      pos.push(Math.cos(th) * r, 0, Math.sin(th) * r);
      uvs.push(i / cols, j / rows);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = j * (cols + 1) + i;
      idx.push(p, p + cols + 1, p + 1, p + 1, p + cols + 1, p + cols + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export function createFoamRingMaterial(clock: { value: number }, u: SplashUniforms): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'gorge:foamRing';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  const r = uv().y;
  const a = uv().x;
  const t = clock as unknown as F1;
  const n = mx_noise_float(vec3(a.mul(38.0), r.mul(5.0).sub(t.mul(1.4)), t.mul(0.5))).mul(0.5).add(0.5);
  const n2 = mx_noise_float(vec3(a.mul(90.0), r.mul(11.0).sub(t.mul(2.4)), 7.0)).mul(0.5).add(0.5);
  const f = n.mul(0.6).add(n2.mul(0.4));
  const band = smoothstep(0.0, 0.18, r).mul(rev(1.0, 0.55, r));
  m.colorNode = vec3(0.95, 0.99, 1.0);
  m.opacityNode = clamp(smoothstep(0.3, 0.68, f).mul(band).mul(0.85).mul(u.life as unknown as F1), 0, 0.9);
  return m;
}

/** A render-group uniform shared by every material that reads it; write `.value` from the CPU. */
export const newUniform = (v = 0): { value: number } => uniform(v).setGroup(renderGroup) as unknown as { value: number };
