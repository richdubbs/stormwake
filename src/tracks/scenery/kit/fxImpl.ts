/**
 * Real FxLibrary: every special effect is a TSL node material driven by ONE shared time uniform
 * (advanced by `update`). No textures, no per-object CPU work: noise is computed in the shader.
 *
 *  - waterfall  : streaky falling sheet (translucent, foam streaks, foam-lit bottom, terraces, bow)
 *  - beam       : soft additive volumetric light shaft (fresnel soft edges, dusty drift, flicker)
 *  - flame      : crossed cards with animated noise fire (additive)
 *  - cloth      : vertex-fluttering banners (amplitude grows away from the top edge); one shared lit
 *                 material, ALL variation (colours, stripes, phase, size, wind axis) lives in vertex
 *                 attributes, so `clothBatch` merges hundreds of banners into one draw call
 *  - mist       : rolling mist column / shell (alpha blended, edge soft)
 *  - pulseStrip : emissive chase along uv.x
 *  - rainbow    : spectral spray-halo band (uv.x along the arc, uv.y across its thickness)
 *
 * Additive effects switch fog off (fog colour would be ADDED) and fade by distance themselves so they
 * stay visible from far away (the gold beacon shaft must read from 350 m).
 */
import * as THREE from 'three/webgpu';
import {
  Fn, abs, atan, attribute, clamp, cos, dot, faceDirection, float, floor, fract, mix, modelPosition,
  normalView, normalize, pow, positionLocal, positionView, renderGroup, saturate, sin, smoothstep, step,
  transformNormalToView, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { ClothPlacement, CreateFxLibrary, FxLibrary, RainbowArcOptions, WaterfallOptions } from './fx';

export type { ClothPlacement, RainbowArcOptions } from './fx';
import type { QualityScale } from './types';

// ───────────────────────────── TSL noise helpers ─────────────────────────────

type F1 = THREE.Node<'float'>;
type F2 = THREE.Node<'vec2'>;

/** Hoskins hash, vec2 -> float in [0,1) (no sin, stable at large coordinates). */
const hash21 = Fn(([p]: [F2]) => {
  const q = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  q.addAssign(dot(q, q.yzx.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
});

/** Smooth 2D value noise in [0,1]. */
const vnoise = Fn(([p]: [F2]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(float(3).sub(f.mul(2)));
  const a = hash21(i);
  const b = hash21(i.add(vec2(1, 0)));
  const c = hash21(i.add(vec2(0, 1)));
  const d = hash21(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});

const clamp01 = (x: F1): F1 => clamp(x, 0, 1);

/**
 * smoothstep with descending edges (1 -> 0 as x rises through [lo, hi]). GLSL calls reversed edges undefined and
 * WGSL rejects them at shader creation when both are constants, so every falling ramp goes through this.
 */
export function smoothstepRev(hi: number | THREE.Node<'float'>, lo: number | THREE.Node<'float'>, x: THREE.Node<'float'>): THREE.Node<'float'> {
  return smoothstep(lo, hi, x).oneMinus();
}

function srgb(c: string): THREE.Color {
  return new THREE.Color(c); // Color manager converts sRGB hex to linear working space
}

// ───────────────────────────── geometry builders ─────────────────────────────

/** Vertical waterfall: panels (+ ledges between them when stepped), bowed outward at the bottom. */
function buildWaterfallGeometry(width: number, height: number, steps: number, bow: number): THREE.BufferGeometry {
  const n = Math.max(1, Math.round(steps));
  const panelH = height / n;
  const ledge = n > 1 ? Math.min(3.5, panelH * 0.55) : 0; // horizontal run of each terrace
  const cols = Math.max(2, Math.min(24, Math.ceil(width / 6)));
  const rowsPerPanel = bow > 0 ? 6 : 2;
  const pos: number[] = [];
  const uvs: number[] = [];
  const wf: number[] = [];
  const idx: number[] = [];
  const bowAt = (yFall: number): number => bow * (yFall / height) * (yFall / height);

  const quadStrip = (
    rows: number, at: (r: number) => { y: number; z: number; fall: number; top: number; toBottom: number; kind: number },
  ): void => {
    const base = pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const p = at(r);
      for (let c = 0; c <= cols; c++) {
        const a = c / cols;
        pos.push((a - 0.5) * width, p.y, p.z);
        uvs.push(a, p.toBottom);
        wf.push(a * width, p.fall, p.top, p.kind);
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i0 = base + r * (cols + 1) + c;
        const i1 = i0 + 1;
        const i2 = i0 + cols + 1;
        const i3 = i2 + 1;
        idx.push(i0, i2, i1, i1, i2, i3);
      }
    }
  };

  let fallAcc = 0;
  for (let k = 0; k < n; k++) {
    const y0 = -k * panelH;
    const z0 = k * ledge;
    quadStrip(rowsPerPanel, (r) => {
      const t = r / rowsPerPanel;
      const yFall = k * panelH + t * panelH;
      return {
        y: -yFall, z: z0 + bowAt(yFall) - (k > 0 ? bowAt(k * panelH) : 0), fall: fallAcc + t * panelH,
        top: t * panelH, toBottom: (1 - t) * panelH, kind: 0,
      };
    });
    fallAcc += panelH;
    if (k < n - 1) {
      // terrace ledge: water runs horizontally to the next drop
      quadStrip(2, (r) => {
        const t = r / 2;
        return {
          y: y0 - panelH, z: z0 + bowAt((k + 1) * panelH) - (k > 0 ? bowAt(k * panelH) : 0) + t * ledge,
          fall: fallAcc + t * ledge * 1.5, top: t * ledge, toBottom: 0, kind: 1,
        };
      });
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aWf', new THREE.Float32BufferAttribute(wf, 4));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Open cone / cylinder shaft from y = 0 to y = height. uv.y: 0 at the base, 1 at the top. */
function buildShaftGeometry(rBottom: number, rTop: number, height: number, seg: number, rows: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, height, seg, rows, true);
  g.translate(0, height / 2, 0);
  return g;
}

/** Three crossed vertical cards (base at y = 0). uv: x 0..1 across, y 0..1 up. */
function buildFlameGeometry(width: number, height: number, cards: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const rows = 6;
  for (let k = 0; k < cards; k++) {
    const a = (k / cards) * Math.PI;
    const cx = Math.cos(a) * width * 0.5;
    const cz = Math.sin(a) * width * 0.5;
    const base = pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      pos.push(-cx, t * height, -cz, cx, t * height, cz);
      uvs.push(0, t, 1, t);
    }
    for (let r = 0; r < rows; r++) {
      const i = base + r * 2;
      idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Merged banner geometry (baked world transforms) with the per-vertex style attributes. */
function buildClothGeometry(list: readonly ClothPlacement[], cols: number, rows: number): THREE.BufferGeometry {
  const nv = list.length * (cols + 1) * (rows + 1);
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const uvs = new Float32Array(nv * 2);
  const style = new Float32Array(nv * 4); // stripes, amplitude (m), phase, wave number per uv.x
  const size = new Float32Array(nv * 4); // width, height, axisX, axisZ
  const ca = new Float32Array(nv * 3);
  const cb = new Float32Array(nv * 3);
  const idx = new Uint32Array(list.length * cols * rows * 6);
  const tmpA = new THREE.Color();
  const tmpB = new THREE.Color();
  let v = 0;
  let ii = 0;
  let maxAmp = 0;
  for (let b = 0; b < list.length; b++) {
    const p = list[b]!;
    const ax = Math.cos(p.yaw);
    const az = -Math.sin(p.yaw); // local +X axis in world (yaw positive turns left about +Y)
    const nx = -az; // local +Z axis = X x Y
    const nz = ax;
    tmpA.set(p.colorA);
    tmpB.set(p.colorB);
    const flutter = p.flutter ?? 1;
    const amp = 0.075 * Math.sqrt(p.width * p.height) * flutter;
    maxAmp = Math.max(maxAmp, amp * 1.6);
    const phase = p.phase ?? ((p.x * 0.37 + p.z * 0.51 + b * 1.7) % (Math.PI * 2));
    const kU = Math.min(Math.PI * 4, Math.max(Math.PI * 1.2, (Math.PI * 2 * p.width) / 2.6));
    const base = v;
    for (let r = 0; r <= rows; r++) {
      const t = r / rows; // 0 top .. 1 bottom
      for (let c = 0; c <= cols; c++) {
        const a = c / cols;
        const lx = (a - 0.5) * p.width;
        pos[v * 3] = p.x + ax * lx;
        pos[v * 3 + 1] = p.y - t * p.height;
        pos[v * 3 + 2] = p.z + az * lx;
        nrm[v * 3] = nx; nrm[v * 3 + 1] = 0; nrm[v * 3 + 2] = nz;
        uvs[v * 2] = a; uvs[v * 2 + 1] = 1 - t;
        style[v * 4] = p.stripes ?? 5; style[v * 4 + 1] = amp; style[v * 4 + 2] = phase; style[v * 4 + 3] = kU;
        size[v * 4] = p.width; size[v * 4 + 1] = p.height; size[v * 4 + 2] = ax; size[v * 4 + 3] = az;
        ca[v * 3] = tmpA.r; ca[v * 3 + 1] = tmpA.g; ca[v * 3 + 2] = tmpA.b;
        cb[v * 3] = tmpB.r; cb[v * 3 + 1] = tmpB.g; cb[v * 3 + 2] = tmpB.b;
        v++;
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i0 = base + r * (cols + 1) + c;
        const i1 = i0 + 1;
        const i2 = i0 + cols + 1;
        const i3 = i2 + 1;
        // counter-clockwise seen from +local Z (front)
        idx[ii++] = i0; idx[ii++] = i2; idx[ii++] = i1;
        idx[ii++] = i1; idx[ii++] = i2; idx[ii++] = i3;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setAttribute('aStyle', new THREE.BufferAttribute(style, 4));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 4));
  g.setAttribute('aCA', new THREE.BufferAttribute(ca, 3));
  g.setAttribute('aCB', new THREE.BufferAttribute(cb, 3));
  g.setIndex(new THREE.BufferAttribute(nv < 65536 ? Uint16Array.from(idx) : idx, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  if (g.boundingSphere) g.boundingSphere.radius += maxAmp + 0.5;
  if (g.boundingBox) g.boundingBox.expandByScalar(maxAmp + 0.5);
  return g;
}

// ───────────────────────────── the library ─────────────────────────────

type NodeLike = number | THREE.Node<'float'>;
const fnode = (x: NodeLike): THREE.Node<'float'> => (typeof x === 'number' ? float(x) : x);

/** Per-material parameters of the mesh-returning fx materials, for the merged palette variants (see FxLibrary.mergeInfo). */
interface MergeMeta {
  kind: 'waterfall' | 'beam' | 'flame' | 'mist' | 'rainbow' | 'cloth' | 'pulse';
  /** aFxP (vec4) and aFxC (linear rgb) values of this material. */
  p: [number, number, number, number];
  c: [number, number, number];
}

export const createFxLibrary: CreateFxLibrary = (q: QualityScale): FxLibrary => {
  const uTime = uniform(0).setGroup(renderGroup);
  /** Cheap setting: fewer noise layers on low/medium. */
  const rich = q.quality === 'ultra' || q.quality === 'high';
  const segDetail = (n: number): number => Math.max(6, Math.round(n * q.detail));

  const meta = new WeakMap<THREE.Material, MergeMeta>();
  const variants = new Map<string, THREE.Material>();
  const materials = new Map<string, THREE.Material>();
  const geometries = new Map<string, THREE.BufferGeometry>();
  const ownedGeo: THREE.BufferGeometry[] = [];
  let disposed = false;

  const cacheMat = (key: string, make: () => THREE.Material): THREE.Material => {
    let m = materials.get(key);
    if (!m) {
      m = make();
      materials.set(key, m);
    }
    return m;
  };
  const cacheGeo = (key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry => {
    let g = geometries.get(key);
    if (!g) {
      g = make();
      geometries.set(key, g);
    }
    return g;
  };

  // ─────────── waterfall ───────────

  /** The waterfall shader; the parameters are constants for a normal material and per-vertex attributes for the merged palette variant. */
  const setupWaterfall = (
    m: THREE.MeshBasicNodeMaterial,
    P: { flow: NodeLike; foam: NodeLike; opacity: NodeLike; phase: NodeLike; base: THREE.Node<'vec3'> },
  ): void => {
    m.transparent = true;
    m.depthWrite = false;
    m.side = THREE.DoubleSide;
    m.name = 'fx:waterfall';
    const wf = attribute('aWf', 'vec4');
    const across = uv().x; // 0..1
    const toBottom = uv().y; // metres to the bottom of this panel
    const xm = wf.x;
    const ym = wf.y;
    const fromTop = wf.z;
    const isLedge = wf.w;
    const t = uTime.mul(P.flow);
    const speed = 8.5;
    const phase = fnode(P.phase);

    const s1 = vnoise(vec2(xm.mul(2.2).add(phase), ym.sub(t.mul(speed)).mul(0.2)));
    const s2 = vnoise(vec2(xm.mul(6.1), ym.sub(t.mul(speed * 1.37)).mul(0.46)));
    let streak = s1.mul(0.55).add(s2.mul(0.45));
    if (rich) {
      const s3 = vnoise(vec2(xm.mul(15.0).add(11.3), ym.sub(t.mul(speed * 1.9)).mul(1.1)));
      streak = s1.mul(0.42).add(s2.mul(0.34)).add(s3.mul(0.24));
    }
    // ledge water runs along the terrace (the noise coordinate keeps flowing outward)
    const streakDense = smoothstep(0.32, 0.78, streak);
    const foamK = fnode(P.foam);
    const foamStreak = smoothstep(float(0.8).sub(foamK.mul(0.3)), 0.97, streak);
    const bottomSplash = smoothstepRev(2.6, 0.0, toBottom).mul(vnoise(vec2(xm.mul(1.7), uTime.mul(1.9))).mul(0.55).add(0.55));
    const topLip = smoothstep(0.0, 1.4, fromTop);
    const foamAmt = clamp01(
      foamStreak.mul(0.85).add(bottomSplash.mul(foamK.mul(0.7).add(0.45))).add(isLedge.mul(0.7)).add(foamK.mul(0.12)),
    );

    const baseC = P.base;
    const deep = baseC.mul(vec3(0.62, 0.88, 0.94));
    const lit = mix(deep, baseC, streakDense.mul(0.8).add(0.1));
    const col = mix(lit, vec3(1.18, 1.2, 1.2), foamAmt);
    m.colorNode = col.add(vec3(0.05, 0.1, 0.1).mul(topLip.oneMinus().mul(0.6)));

    const edge = across.min(across.oneMinus());
    const rag = vnoise(vec2(ym.mul(0.9), phase)).mul(0.04);
    const edgeFade = smoothstep(0.0, 0.07, edge.sub(rag));
    let a = mix(float(0.68), float(1.0), streakDense.mul(0.6).add(foamAmt.mul(0.7)));
    a = a.mul(mix(float(0.55), float(1), topLip)).mul(edgeFade).mul(P.opacity);
    m.opacityNode = clamp01(a);
  };

  const waterfallMaterial = (flow: number, foam: number, tint: string, opacity: number): THREE.Material =>
    cacheMat(`wf|${flow}|${foam}|${tint}|${opacity}`, () => {
      const m = new THREE.MeshBasicNodeMaterial();
      const base = srgb(tint);
      const phase = Math.abs(hashStr(tint)) % 97;
      setupWaterfall(m, { flow, foam, opacity, phase, base: vec3(base.r, base.g, base.b) });
      meta.set(m, { kind: 'waterfall', p: [flow, foam, opacity, phase], c: [base.r, base.g, base.b] });
      return m;
    });

  const waterfall = (o: WaterfallOptions): THREE.Mesh => {
    const steps = Math.max(1, Math.round(o.steps ?? 1));
    const bow = o.bow ?? 0;
    const geo = cacheGeo(`wfg|${o.width}|${o.height}|${steps}|${bow}`, () => buildWaterfallGeometry(o.width, o.height, steps, bow));
    const mat = waterfallMaterial(o.flow ?? 1, o.foam ?? 0.55, o.tint ?? '#c4f5f2', o.opacity ?? 0.85);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'fx:waterfall';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    return mesh;
  };

  // ─────────── beam ───────────

  const setupBeam = (
    m: THREE.MeshBasicNodeMaterial,
    P: { color: THREE.Node<'vec3'>; intensity: NodeLike; flicker: NodeLike; local: THREE.Node<'vec3'>; origin: THREE.Node<'vec3'> },
  ): void => {
    m.transparent = true;
    m.depthWrite = false;
    m.blending = THREE.AdditiveBlending;
    m.side = THREE.DoubleSide;
    m.fog = false;
    m.name = 'fx:beam';
    const h01 = uv().y;
    const viewDir = normalize(positionView.negate());
    const facing = abs(dot(normalView, viewDir));
    const fres = pow(facing, 1.35).mul(0.9).add(0.1);
    const along = smoothstep(0.0, 0.05, h01).mul(pow(h01.oneMinus(), 1.15));
    const ang = atan(P.local.z, P.local.x);
    const phase = hash21(vec2(P.origin.x.mul(0.137), P.origin.z.mul(0.291))).mul(20);
    const dust = vnoise(vec2(ang.mul(1.7).add(phase), h01.mul(3.0).sub(uTime.mul(0.35))));
    const dustK = mix(float(0.78), float(1.22), dust);
    const flick = float(1).add(
      sin(uTime.mul(9.0).add(phase)).mul(0.5).add(sin(uTime.mul(23.7).add(phase.mul(1.9))).mul(0.5)).mul(fnode(P.flicker).mul(0.35)),
    );
    const dist = positionView.length();
    const nearFade = smoothstep(1.5, 9.0, dist);
    m.colorNode = P.color.mul(P.intensity);
    m.opacityNode = clamp01(fres.mul(along).mul(dustK).mul(flick).mul(nearFade).mul(0.55));
  };

  const beamMaterial = (color: string, intensity: number, flicker: number): THREE.Material =>
    cacheMat(`bm|${color}|${intensity}|${flicker}`, () => {
      const m = new THREE.MeshBasicNodeMaterial();
      const c = srgb(color);
      setupBeam(m, { color: vec3(c.r, c.g, c.b), intensity, flicker, local: positionLocal, origin: modelPosition });
      meta.set(m, { kind: 'beam', p: [intensity, flicker, 0, 0], c: [c.r, c.g, c.b] });
      return m;
    });

  const beam: FxLibrary['beam'] = (o) => {
    const seg = segDetail(24);
    const geo = cacheGeo(`bmg|${o.radiusBottom}|${o.radiusTop}|${o.height}|${seg}`, () => buildShaftGeometry(o.radiusBottom, o.radiusTop, o.height, seg, 8));
    const mesh = new THREE.Mesh(geo, beamMaterial(o.color, o.intensity, o.flicker ?? 0.15));
    mesh.name = 'fx:beam';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 4;
    return mesh;
  };

  // ─────────── flame ───────────

  const setupFlame = (
    m: THREE.MeshBasicNodeMaterial,
    P: { color: THREE.Node<'vec3'>; intensity: NodeLike; origin: THREE.Node<'vec3'> },
  ): void => {
    m.transparent = true;
    m.depthWrite = false;
    m.blending = THREE.AdditiveBlending;
    m.side = THREE.DoubleSide;
    m.fog = false;
    m.name = 'fx:flame';
    const h = uv().y;
    const x = uv().x.mul(2).sub(1);
    const phase = hash21(vec2(P.origin.x.mul(0.173), P.origin.z.mul(0.311))).mul(30);
    const t = uTime;
    const n1 = vnoise(vec2(x.mul(1.5).add(phase), h.mul(2.2).sub(t.mul(2.7))));
    const n2 = vnoise(vec2(x.mul(3.6).sub(phase), h.mul(4.6).sub(t.mul(4.3))));
    const n = n1.mul(0.62).add(n2.mul(0.38));
    const sway = n.sub(0.5).mul(0.9).mul(h);
    const xs = x.add(sway);
    const halfW = pow(h.oneMinus(), 0.62).mul(0.95);
    const d = abs(xs).div(halfW.max(0.001));
    const tongue = vnoise(vec2(x.mul(2.4).add(phase.mul(0.7)), t.mul(3.1)));
    const cutH = float(1).sub(pow(abs(xs), 1.5)).mul(tongue.mul(0.4).add(0.6));
    const tip = smoothstepRev(cutH, cutH.sub(0.32), h);
    const body = smoothstepRev(1.0, 0.2, d).mul(tip);
    const core = pow(clamp01(d.oneMinus()), 1.4).mul(pow(h.oneMinus(), 0.9)).mul(1.15);
    const heat = clamp01(core.mul(0.85).add(n.sub(0.5).mul(0.3)).add(body.mul(0.18)));
    const mid = P.color;
    const hot = mix(mid, vec3(1.25, 1.1, 0.8), 0.6);
    const low = mid.mul(vec3(0.6, 0.2, 0.1));
    let col = mix(low, mid, smoothstep(0.05, 0.45, heat));
    col = mix(col, hot, smoothstep(0.62, 0.98, heat));
    m.colorNode = col.mul(P.intensity);
    m.opacityNode = clamp01(body.mul(smoothstep(0.0, 0.06, h)).mul(1.1));
  };

  const flameMaterial = (color: string, intensity: number): THREE.Material =>
    cacheMat(`fl|${color}|${intensity}`, () => {
      const m = new THREE.MeshBasicNodeMaterial();
      const c = srgb(color);
      setupFlame(m, { color: vec3(c.r, c.g, c.b), intensity, origin: modelPosition });
      meta.set(m, { kind: 'flame', p: [intensity, 0, 0, 0], c: [c.r, c.g, c.b] });
      return m;
    });

  const flame: FxLibrary['flame'] = (o) => {
    const geo = cacheGeo(`flg|${o.width}|${o.height}`, () => buildFlameGeometry(o.width, o.height, rich ? 3 : 2));
    const mesh = new THREE.Mesh(geo, flameMaterial(o.color ?? '#ff7a1a', o.intensity ?? 1.6));
    mesh.name = 'fx:flame';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 5;
    return mesh;
  };

  // ─────────── cloth ───────────

  const clothMaterial = (): THREE.Material =>
    cacheMat('cloth', () => {
      const m = new THREE.MeshLambertNodeMaterial();
      m.side = THREE.DoubleSide;
      m.name = 'fx:cloth';
      const aStyle = attribute('aStyle', 'vec4');
      const aSize = attribute('aSize', 'vec4');
      const aCA = attribute('aCA', 'vec3');
      const aCB = attribute('aCB', 'vec3');
      const hang = uv().y.oneMinus(); // 0 at the top edge
      const grow = pow(hang, 1.2); // amplitude envelope, 0 at the pinned top edge
      const amp = aStyle.y;
      const ph = aStyle.z;
      const kU = aStyle.w;
      const t = uTime;
      const a1 = kU.mul(uv().x).sub(t.mul(5.2)).add(hang.mul(2.8)).add(ph);
      const a2 = kU.mul(0.63).mul(uv().x).sub(t.mul(3.3)).add(hang.mul(4.4)).add(ph.mul(1.7));
      const w1 = sin(a1);
      const w2 = sin(a2).mul(0.5);
      const gust = sin(t.mul(1.1).add(ph)).mul(0.35).add(0.75);
      const dz = w1.add(w2).mul(amp).mul(grow);
      const dx = amp.mul(grow).mul(gust).mul(0.9).add(w2.mul(amp).mul(grow).mul(0.2));
      const dy = amp.mul(hang).mul(hang).mul(gust).mul(-0.28);
      const axx = aSize.z;
      const axz = aSize.w;
      // local (dx, dz) -> world: X axis (ax, az), Z axis (-az, ax)
      const disp = vec3(axx.mul(dx).sub(axz.mul(dz)), dy, axz.mul(dx).add(axx.mul(dz)));
      m.positionNode = positionLocal.add(disp);

      // analytic normal of the displaced sheet
      const width = aSize.x.max(0.01);
      const height = aSize.y.max(0.01);
      const dA = cos(a1).mul(kU).add(cos(a2).mul(kU.mul(0.315)));
      const fx = amp.mul(grow).mul(dA).div(width);
      const dgrow = pow(hang, 0.2).mul(1.2);
      const dfdh = amp.mul(dgrow.mul(w1.add(w2)).add(grow.mul(cos(a1).mul(2.8).add(cos(a2).mul(2.2)))));
      const fy = dfdh.negate().div(height);
      const nl = normalize(vec3(fx.negate(), fy.negate(), 1));
      const nw = vec3(axx.mul(nl.x).sub(axz.mul(nl.z)), nl.y, axz.mul(nl.x).add(axx.mul(nl.z)));
      m.normalNode = transformNormalToView(nw).mul(faceDirection);

      const stripe = step(0.5, fract(uv().x.mul(aStyle.x)));
      const hem = smoothstepRev(0.045, 0.02, hang); // darker sleeve at the top
      const weave = sin(uv().y.mul(height).mul(46)).mul(0.03).add(0.97);
      const fold = w1.mul(0.5).add(w2).mul(grow).mul(0.06).add(1);
      const col = mix(aCA, aCB, stripe).mul(weave).mul(fold);
      m.colorNode = mix(col, col.mul(0.35), hem);
      m.emissiveNode = col.mul(0.1);
      meta.set(m, { kind: 'cloth', p: [0, 0, 0, 0], c: [1, 1, 1] });
      return m;
    });

  const clothBatch = (list: readonly ClothPlacement[]): THREE.Mesh => {
    const cols = Math.max(4, Math.round(10 * q.detail));
    const rows = Math.max(4, Math.round(8 * q.detail));
    const geo = buildClothGeometry(list, cols, rows);
    ownedGeo.push(geo);
    const mesh = new THREE.Mesh(geo, clothMaterial());
    mesh.name = 'fx:cloth';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  };

  const cloth: FxLibrary['cloth'] = (o) =>
    clothBatch([{ x: 0, y: 0, z: 0, yaw: 0, width: o.width, height: o.height, colorA: o.colorA, colorB: o.colorB, stripes: o.stripes, flutter: o.flutter, phase: 0 }]);

  // ─────────── mist ───────────

  const setupMist = (
    m: THREE.MeshBasicNodeMaterial,
    P: { color: THREE.Node<'vec3'>; density: NodeLike; local: THREE.Node<'vec3'> },
  ): void => {
    m.transparent = true;
    m.depthWrite = false;
    m.side = THREE.DoubleSide;
    m.name = 'fx:mist';
    const h01 = uv().y;
    const viewDir = normalize(positionView.negate());
    const facing = abs(dot(normalView, viewDir));
    const fres = pow(facing, 1.1);
    const p = P.local;
    const swirl = uTime.mul(0.12);
    const n1 = vnoise(vec2(p.x.mul(0.21).add(p.y.mul(0.045)).add(swirl), p.z.mul(0.21).sub(uTime.mul(0.1)).sub(p.y.mul(0.06))));
    const n2 = vnoise(vec2(p.z.mul(0.43).sub(swirl.mul(1.6)).add(7.3), p.x.mul(0.43).add(p.y.mul(0.11)).sub(uTime.mul(0.22))));
    const n = n1.mul(0.6).add(n2.mul(0.4));
    const vert = smoothstep(0.0, 0.2, h01).mul(pow(h01.oneMinus(), 0.9));
    m.colorNode = P.color.mul(mix(float(0.9), float(1.12), n));
    m.opacityNode = clamp01(fres.mul(vert).mul(smoothstep(0.18, 0.85, n)).mul(fnode(P.density).mul(0.85)));
  };

  const mistMaterial = (tint: string, density: number): THREE.Material =>
    cacheMat(`mi|${tint}|${density}`, () => {
      const m = new THREE.MeshBasicNodeMaterial();
      const c = srgb(tint);
      setupMist(m, { color: vec3(c.r, c.g, c.b), density, local: positionLocal });
      meta.set(m, { kind: 'mist', p: [density, 0, 0, 0], c: [c.r, c.g, c.b] });
      return m;
    });

  const mist: FxLibrary['mist'] = (o) => {
    const seg = segDetail(28);
    const geo = cacheGeo(`mig|${o.radius}|${o.height}|${seg}`, () => buildShaftGeometry(o.radius, o.radius * 1.35, o.height, seg, 6));
    const mesh = new THREE.Mesh(geo, mistMaterial(o.tint ?? '#eef6f8', o.density ?? 1));
    mesh.name = 'fx:mist';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 3;
    return mesh;
  };

  // ─────────── pulse strip ───────────

  const pulseStrip: FxLibrary['pulseStrip'] = (color, speed, intensity) =>
    cacheMat(`ps|${color}|${speed}|${intensity}`, () => {
      const m = new THREE.MeshBasicNodeMaterial();
      m.name = 'fx:pulseStrip';
      const x = uv().x;
      const chase = cos(x.sub(uTime.mul(speed)).mul(Math.PI * 2)).mul(0.5).add(0.5);
      const glow = pow(chase, 3).mul(0.8).add(0.28);
      const c = srgb(color);
      m.colorNode = vec3(c.r, c.g, c.b).mul(glow.mul(intensity));
      // ADDITIVE (budget): the kit folds every strip drawn through kit.custom() into ONE palette material (pulsePalette)
      m.userData.pulse = { color: [c.r, c.g, c.b], speed, intensity };
      meta.set(m, { kind: 'pulse', p: [speed, intensity, 0, 0], c: [c.r, c.g, c.b] });
      return m;
    });

  /** The pulse strip shader with colour, speed and intensity read per vertex (`color` = linear rgb, `aPulse` = speed, intensity). */
  const pulsePalette = (): THREE.Material => {
    let m = variants.get('pulse');
    if (!m) {
      const mm = new THREE.MeshBasicNodeMaterial();
      mm.name = 'fx:pulseStrip';
      const pu = attribute('aPulse', 'vec2');
      const x = uv().x;
      const chase = cos(x.sub(uTime.mul(pu.x)).mul(Math.PI * 2)).mul(0.5).add(0.5);
      const glow = pow(chase, 3).mul(0.8).add(0.28);
      mm.colorNode = attribute('color', 'vec3').mul(glow.mul(pu.y));
      variants.set('pulse', (m = mm));
    }
    return m;
  };

  // ─────────── rainbow ───────────

  const setupRainbow = (m: THREE.MeshBasicNodeMaterial, intensity: NodeLike): void => {
    m.transparent = true;
    m.depthWrite = false;
    m.side = THREE.FrontSide; // tube shells: the camera sees the near half from either side
    m.fog = false;
    m.blending = THREE.AdditiveBlending;
    m.name = 'fx:rainbow';
    // Tube convention (THREE.TorusGeometry): uv.x runs along the arc, uv.y = tube angle / 2PI with the outer
    // edge at 0 and the inner edge at 0.5. Radial position across the band = (1 - cos v) / 2 -> red outside, violet inside.
    const v = uv().y.mul(Math.PI * 2);
    const band = cos(v).mul(-0.5).add(0.5).mul(0.78);
    const spec = cos(band.add(vec3(0.0, 0.33, 0.67)).mul(Math.PI * 2)).mul(0.5).add(0.5);
    const pastel = mix(vec3(1, 1, 1), spec, 0.8);
    const along = smoothstep(0.0, 0.14, uv().x).mul(smoothstepRev(1.0, 0.86, uv().x));
    const viewDir = normalize(positionView.negate());
    const facing = abs(dot(normalView, viewDir));
    const shimmer = vnoise(vec2(uv().x.mul(9.0).add(uTime.mul(0.25)), uv().y.mul(3.0))).mul(0.35).add(0.75);
    m.colorNode = pastel.mul(intensity);
    m.opacityNode = clamp01(along.mul(pow(facing, 1.1)).mul(shimmer).mul(0.55));
  };

  const rainbowMaterial = (intensity: number): THREE.Material =>
    cacheMat(`rb|${intensity}`, () => {
      const m = new THREE.MeshBasicNodeMaterial();
      setupRainbow(m, intensity);
      meta.set(m, { kind: 'rainbow', p: [intensity, 0, 0, 0], c: [1, 1, 1] });
      return m;
    });

  const rainbow: FxLibrary['rainbow'] = (intensity = 1) => rainbowMaterial(intensity);

  const rainbowArc = (o: RainbowArcOptions): THREE.Mesh => {
    const seg = segDetail(40);
    const geo = new THREE.TorusGeometry(o.radius, o.thickness / 2, 8, seg, o.arc ?? Math.PI);
    geo.scale(1, 1, 0.12); // flat band standing in the XY plane, facing +Z / -Z
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    ownedGeo.push(geo);
    const mesh = new THREE.Mesh(geo, rainbowMaterial(o.intensity ?? 1));
    mesh.name = 'fx:rainbowArc';
    mesh.castShadow = false;
    mesh.renderOrder = 6;
    return mesh;
  };

  // ─────────── merge variants (ADDITIVE, budget pass) ───────────

  /**
   * The palette variant of a mesh-returning fx material: the same shader with its parameters (colour, intensity, flow...) and
   * its object-space inputs (position, object origin) read from per-vertex attributes, so meshes of DIFFERENT materials of
   * one family can be merged into one draw. Normal materials are untouched.
   */
  const variantOf = (kind: MergeMeta['kind'], mat: THREE.Material): THREE.Material => {
    if (kind === 'cloth') return mat;
    if (kind === 'pulse') return pulsePalette();
    let v = variants.get(kind);
    if (v) return v;
    const m = new THREE.MeshBasicNodeMaterial();
    const p = attribute('aFxP', 'vec4');
    const c = attribute('aFxC', 'vec3');
    const local = attribute('aLocal', 'vec3');
    const origin = attribute('aOrigin', 'vec3');
    if (kind === 'waterfall') setupWaterfall(m, { flow: p.x, foam: p.y, opacity: p.z, phase: p.w, base: c });
    else if (kind === 'beam') setupBeam(m, { color: c, intensity: p.x, flicker: p.y, local, origin });
    else if (kind === 'flame') setupFlame(m, { color: c, intensity: p.x, origin });
    else if (kind === 'mist') setupMist(m, { color: c, density: p.x, local });
    else setupRainbow(m, p.x);
    variants.set(kind, (v = m));
    return v;
  };

  const mergeInfo: NonNullable<FxLibrary['mergeInfo']> = (material) => {
    const mt = meta.get(material);
    if (!mt) return null;
    const attributes: Record<string, number[]> = mt.kind === 'cloth' ? {} : mt.kind === 'pulse' ? { color: [...mt.c], aPulse: [mt.p[0], mt.p[1]] } : { aFxP: [...mt.p], aFxC: [...mt.c] };
    return {
      kind: mt.kind,
      variant: variantOf(mt.kind, material),
      attributes,
      local: mt.kind === 'beam' || mt.kind === 'mist',
      origin: mt.kind === 'beam' || mt.kind === 'flame',
      identityOnly: mt.kind === 'cloth',
    };
  };

  // ─────────── per-frame + teardown ───────────

  const update: FxLibrary['update'] = (time) => {
    uTime.value = time % 7200;
  };

  const dispose: FxLibrary['dispose'] = () => {
    if (disposed) return;
    disposed = true;
    for (const m of materials.values()) m.dispose();
    for (const m of variants.values()) m.dispose();
    variants.clear();
    for (const g of geometries.values()) g.dispose();
    for (const g of ownedGeo) g.dispose();
    materials.clear();
    geometries.clear();
    ownedGeo.length = 0;
  };

  return {
    waterfall, beam, flame, cloth, mist, pulseStrip, rainbow, update, dispose,
    clothBatch, rainbowArc, time: uTime, mergeInfo, pulsePalette,
  };
};

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h | 0;
}

// Keep unused-import linters quiet for helpers used only in some quality branches.
void saturate;
void vec4;
