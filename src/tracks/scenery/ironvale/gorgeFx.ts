/**
 * Special effects of the gorge set-piece (TSL node materials, no textures): welding-arc sparks and popping rivets
 * (looping ballistic sprites), the collapse splash (rising foam wall, expanding foam ring, ballistic spray) and a
 * soft glow sprite. Every material is driven by a time uniform (the shared fx clock or the seconds since impact), so the
 * CPU only writes a handful of uniforms / one transform per frame. The caller owns (disposes) geometry and materials.
 */
import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, cameraPosition, clamp, cos, dot, float, fract, length, mix, modelViewMatrix, mx_noise_float, normalView,
  normalize, positionGeometry, positionView, pow, renderGroup, smoothstep, step, uniform, uv, vec2, vec3, vec4,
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
 * Looping welding sparks / flying rivets / rising embers. Each sprite repeats every `life` seconds (phase-shifted): it
 * leaves its origin with a velocity, falls under gravity, cools from blue-white through orange and dies at the water
 * (local y = waterY). Sparks are drawn as STREAKS stretched along their projected velocity (rotationNode). `tint` >= 2
 * marks an EMBER (tint - 2 is its colour): it rises slowly instead of falling. `clock` is the shared fx time uniform.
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
  const ember = step(1.5, info.w);
  const tint = info.w.sub(ember.mul(2));
  const grav = mix(float(-9.8), float(0.6), ember);
  const age = fract(t.div(life).add(info.z)).mul(life).toVarying('sparkAge');
  const pos = org.add(vel.mul(age)).add(vec3(0, 1, 0).mul(grav.mul(0.5).mul(age).mul(age)));
  m.positionNode = pos;
  const velNow = vel.add(vec3(0, 1, 0).mul(grav.mul(age)));
  const speed = length(velNow);
  const vv = modelViewMatrix.mul(vec4(velNow, 0)).xy;
  m.rotationNode = atan(vv.y, vv.x);
  const k = age.div(life);
  const shrink = float(1).sub(k.mul(0.5));
  const streakLen = info.x.mul(float(1).add(clamp(speed.mul(0.38), 0, 3.2)).mul(float(1).sub(ember)).add(ember)).mul(shrink);
  m.scaleNode = vec2(streakLen, info.x.mul(0.5).mul(shrink));
  const q = uv().sub(0.5);
  const d = length(vec2(q.x.mul(1.0), q.y.mul(1.0)));
  const core = rev(0.5, 0.0, d).mul(0.9).add(rev(0.2, 0.0, d).mul(1.7));
  const alive = step(waterY, pos.y);
  const hot = vec3(0.8, 0.92, 1.35);
  const warm = vec3(1.5, 0.62, 0.14);
  const col = mix(hot, warm, smoothstep(0.0, 0.8, age).mul(float(1).sub(tint.mul(0.7))).max(ember));
  m.colorNode = col.mul(float(2.6).add(tint.mul(1.4)));
  m.opacityNode = core.mul(alive).mul(rev(1.0, 0.5, k)).mul(gate as unknown as F1);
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
 * Large additive glows in one batch: tint 0 = a soft flare halo (colour A), tint 1 = a welding-arc flash (colour B): a
 * blinding hot-spot core, rotating star rays and a soft wide halo. HDR gains, flicker off the shared clock; `gate` (0..1)
 * fades the whole field.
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
  const arcFlick = mx_noise_float(vec3(t.mul(34.0), info.z.mul(9.0), 1.7)).mul(0.5).add(0.5);
  m.scaleNode = vec2(info.x.mul(flick.mul(0.25).add(0.85)));
  const q = uv().sub(0.5);
  const d = length(q).mul(2);
  const ang = atan(q.y, q.x);
  const a = new THREE.Color(colorA);
  const b = new THREE.Color(colorB);
  m.colorNode = mix(vec3(a.r, a.g, a.b).mul(gainA), vec3(b.r, b.g, b.b).mul(gainB), info.w);
  const halo = pow(rev(1.0, 0.0, d), 2.4);
  // arc: pin-point white core + 6 star rays that shimmer + tight blue bloom
  const rays = pow(abs(cos(ang.mul(3.0).add(t.mul(2.3).add(info.z.mul(6.0))))), 9.0).mul(pow(rev(1.0, 0.0, d), 3.0));
  const core = pow(rev(0.28, 0.0, d), 2.0).mul(3.0);
  const arc = halo.mul(0.35).add(rays.mul(1.1)).add(core).mul(arcFlick.mul(0.8).add(0.35));
  m.opacityNode = mix(halo.mul(flick), arc, info.w).mul(gate as unknown as F1);
  return m;
}

// ───────────────────────────── drain streams ─────────────────────────────

export interface StreamSeed {
  /** Top of the stream (the pipe lip), world coordinates. */
  x: number; y: number; z: number;
  /** Horizontal unit direction the jet leaves in (away from the wall). */
  nx: number; nz: number;
  /** Fall height (m) to the water and horizontal reach (m) at the bottom. */
  drop: number; bow: number;
  /** Full width at the lip (m). */
  width: number;
  seed: number;
}

/**
 * Curved falling streams: a parabolic jet (horizontal at the lip, vertical at the water) as a ribbon that the vertex shader
 * turns to face the camera (rotation about the vertical through the stream), widening and breaking up as it falls.
 * One merged geometry for every stream: attributes aSide (+/-1), aHalf (half width), aSeed; uv.x across, uv.y along (0 lip .. 1 water).
 */
export function buildStreamGeometry(seeds: readonly StreamSeed[], rows = 10): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const side: number[] = [];
  const half: number[] = [];
  const sd: number[] = [];
  const idx: number[] = [];
  let minX = Infinity; let minY = Infinity; let minZ = Infinity;
  let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
  for (const st of seeds) {
    const base = pos.length / 3;
    for (let i = 0; i < rows; i++) {
      const t = i / (rows - 1);
      const cx = st.x + st.nx * st.bow * t;
      const cy = st.y - st.drop * t * t;
      const cz = st.z + st.nz * st.bow * t;
      const hw = st.width * (0.17 + 0.3 * Math.pow(t, 0.7));
      for (const sg of [-1, 1]) {
        pos.push(cx, cy, cz);
        uvs.push((sg + 1) / 2, t);
        side.push(sg);
        half.push(hw);
        sd.push(st.seed);
      }
      minX = Math.min(minX, cx); maxX = Math.max(maxX, cx); minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
      minZ = Math.min(minZ, cz); maxZ = Math.max(maxZ, cz);
    }
    for (let i = 0; i < rows - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aHalf', new THREE.Float32BufferAttribute(half, 1));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(sd, 1));
  g.setIndex(idx);
  const pad = 4;
  g.boundingBox = new THREE.Box3(new THREE.Vector3(minX - pad, minY - pad, minZ - pad), new THREE.Vector3(maxX + pad, maxY + pad, maxZ + pad));
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  return g;
}

/**
 * Water stream: camera-facing ribbon, translucent water with scrolling streaks, ragged edges, foam building toward the
 * water, and a fade-out when the camera is within a few metres (no white sticks in the lens).
 */
export function createStreamMaterial(clock: { value: number }): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'gorge:stream';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  const side = attribute('aSide', 'float');
  const half = attribute('aHalf', 'float');
  const seed = attribute('aSeed', 'float');
  const toCam = cameraPosition.sub(positionGeometry);
  const perp = normalize(vec3(toCam.z, 0, toCam.x.negate()));
  m.positionNode = positionGeometry.add(perp.mul(side.mul(half)));
  const t = clock as unknown as F1;
  const across = uv().x;
  const v = uv().y;
  const n1 = mx_noise_float(vec3(across.mul(6.0), v.mul(1.8).sub(t.mul(4.6)), seed)).mul(0.5).add(0.5);
  const n2 = mx_noise_float(vec3(across.mul(17.0), v.mul(5.0).sub(t.mul(8.5)), seed.add(3.1))).mul(0.5).add(0.5);
  const streak = n1.mul(0.6).add(n2.mul(0.4));
  const edgeW = float(0.22).add(n2.mul(0.18));
  const edge = smoothstep(0.0, edgeW, across).mul(smoothstep(0.0, edgeW, across.oneMinus()));
  const foam = clamp(smoothstep(0.5, 1.0, v).mul(n2.mul(0.5).add(0.6)).add(smoothstep(0.55, 0.85, streak).mul(0.5)), 0, 1);
  m.colorNode = mix(vec3(0.5, 0.7, 0.74), vec3(1.0, 1.02, 1.03), foam);
  const near = smoothstep(1.5, 6.0, length(positionView));
  m.opacityNode = clamp(edge.mul(float(0.32).add(streak.mul(0.7))).mul(smoothstep(0.0, 0.05, v)).mul(near), 0, 0.88);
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
