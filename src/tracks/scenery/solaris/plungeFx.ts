/**
 * TSL materials and small effect geometry for the Solaris Spillway Plunge sector. Everything animates from the
 * shared fx time uniform (`ctx.fx.time`), so nothing here runs per frame on the CPU.
 *
 *  - foamRibbonMaterial: streaky white water along a strip (uv.x along the flow, uv.y across 0..1)
 *  - cauldronMaterial:   the churning plunge-pool disc: radial ring pulses + turbulent foam, centred on a point
 *  - screenMaterial:     jumbotron / scoreboard panel (scrolling colour bars, scanlines, blinking cells)
 *  - crowdMaterial:      cheering spectators (instanced; vertical bob + arm-up pulse driven by instanceIndex)
 */
import * as THREE from 'three/webgpu';
import {
  atan, attribute, clamp, cos, float, floor, fract, instanceIndex, length, mix, mx_noise_float, positionLocal, positionWorld, sin,
  smoothstep, uv, vec2, vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
/** The shared fx time uniform (a TSL uniform node typed as `{ value }` by the fx contract). */
export type UniformLike = { value: number };

type F = THREE.Node<'float'>;

const rev = (hi: number | F, lo: number | F, x: F): F => smoothstep(lo, hi, x).oneMinus();

/**
 * Foam on a flowing strip. uv.x = metres along the flow, uv.y = 0..1 across (faded at both edges), attribute
 * `aEnd` (0..1..0 hump along the flow) fades the strip's upstream and downstream ends.
 */
export function foamRibbonMaterial(time: UniformLike, strength = 1, speed = 5): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'plunge:foamRibbon';
  const t = time as unknown as F;
  const along = uv().x;
  const across = uv().y;
  const n1 = mx_noise_float(vec3(along.mul(0.55).sub(t.mul(speed * 0.5)), across.mul(7.0), t.mul(0.3))).mul(0.5).add(0.5);
  const n2 = mx_noise_float(vec3(along.mul(1.7).sub(t.mul(speed)), across.mul(15.0).add(3.0), t.mul(0.8))).mul(0.5).add(0.5);
  const f = n1.mul(0.6).add(n2.mul(0.4));
  const edge = smoothstep(0.0, 0.28, across).mul(rev(1.0, 0.72, across)).mul(smoothstep(0.0, 0.5, attribute('aEnd', 'float')));
  m.colorNode = vec3(0.96, 0.99, 1.0);
  m.opacityNode = clamp(smoothstep(0.34, 0.66, f).mul(edge).mul(strength), 0, 1);
  return m;
}

/** Churning plunge-pool foam: radial pulses and turbulence around (cx, cz) out to `radius` (world space). */
export function cauldronMaterial(time: UniformLike, cx: number, cz: number, radius: number): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'plunge:cauldron';
  const t = time as unknown as F;
  const p = vec2(positionWorld.x.sub(cx), positionWorld.z.sub(cz));
  const r = length(p);
  const ang = atan(p.y, p.x);
  const n1 = mx_noise_float(vec3(p.x.mul(0.22), p.y.mul(0.22), t.mul(0.7))).mul(0.5).add(0.5);
  const n2 = mx_noise_float(vec3(p.x.mul(0.7).add(9.0), p.y.mul(0.7), t.mul(1.6))).mul(0.5).add(0.5);
  const n3 = mx_noise_float(vec3(ang.mul(3.0), r.mul(0.35).sub(t.mul(1.1)), t.mul(0.4))).mul(0.5).add(0.5);
  const turb = n1.mul(0.45).add(n2.mul(0.3)).add(n3.mul(0.25));
  const pulse = sin(r.mul(0.62).sub(t.mul(2.6)).add(n1.mul(3.0))).mul(0.5).add(0.5);
  const body = rev(radius, radius * 0.18, r); // 1 at the heart, 0 at the rim
  const ring = smoothstep(0.55, 0.95, pulse).mul(rev(radius, radius * 0.45, r));
  const core = rev(radius * 0.42, 0.0, r).mul(0.5);
  const a = turb.mul(1.25).add(ring.mul(0.35)).add(core).sub(0.52).mul(body.add(0.15));
  m.colorNode = mix(vec3(0.78, 0.95, 0.97), vec3(1.0, 1.0, 1.0), clamp(turb.sub(0.3).mul(2.0), 0, 1));
  m.opacityNode = clamp(a.mul(1.6), 0, 0.92).mul(rev(radius, radius * 0.82, r));
  return m;
}

/** Jumbotron panel: scrolling colour bars + scanlines + a blinking cell grid, HDR so it blooms. */
export function screenMaterial(time: UniformLike, phase = 0): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'plunge:screen';
  const t = time as unknown as F;
  const x = uv().x;
  const y = uv().y;
  const bars = floor(x.mul(14.0).add(t.mul(1.7)).add(phase));
  const hue = fract(bars.mul(0.173).add(t.mul(0.07)));
  const c1 = vec3(
    cos(hue.mul(6.283)).mul(0.5).add(0.5), cos(hue.add(0.33).mul(6.283)).mul(0.5).add(0.5), cos(hue.add(0.66).mul(6.283)).mul(0.5).add(0.5),
  );
  const cell = floor(x.mul(28.0)).add(floor(y.mul(8.0)).mul(7.0));
  const blink = fract(sin(cell.mul(12.9898).add(floor(t.mul(2.0)))).mul(43758.5453)).greaterThan(0.72).select(float(1), float(0.35));
  const scan = sin(y.mul(220.0)).mul(0.12).add(0.88);
  const band = smoothstep(0.34, 0.4, y).mul(rev(0.7, 0.64, y));
  const base = vec3(0.04, 0.09, 0.14);
  m.colorNode = mix(base, c1.mul(blink).mul(2.4), band).mul(scan).add(vec3(0.0, 0.25, 0.4).mul(rev(1.0, 0.92, y)));
  return m;
}

/** A tiny spectator: open tapered body (white, tinted per instance) + skin-toned octahedron head via vertex colours. */
export function crowdGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.15, 0.25, 0.92, 5, 1, true);
  body.translate(0, 0.46, 0);
  const head = new THREE.OctahedronGeometry(0.19, 0);
  head.translate(0, 1.1, 0);
  const paint = (g: THREE.BufferGeometry, r: number, gr: number, b: number): THREE.BufferGeometry => {
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = r; col[i * 3 + 1] = gr; col[i * 3 + 2] = b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  paint(body, 1, 1, 1);
  paint(head, 0.78, 0.55, 0.42);
  const b2 = body.toNonIndexed();
  const h2 = head.toNonIndexed();
  for (const g of [b2, h2]) g.deleteAttribute('uv');
  const merged = mergeGeometries([b2, h2], false)!;
  body.dispose(); head.dispose(); b2.dispose(); h2.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

/** Cheering crowd material: lit, per-instance clothing colour (instanceColor) and a GPU bob + arms pulse. */
export function crowdMaterial(time: UniformLike): THREE.MeshLambertNodeMaterial {
  const m = new THREE.MeshLambertNodeMaterial();
  m.name = 'plunge:crowd';
  m.vertexColors = true;
  const t = time as unknown as F;
  const id = instanceIndex.toFloat();
  const beat = sin(t.mul(5.5).add(id.mul(2.13))).mul(0.5).add(0.5);
  const jump = beat.mul(beat).mul(0.16).mul(smoothstep(0.2, 0.9, sin(t.mul(0.7).add(id.mul(0.37))).mul(0.5).add(0.5)).add(0.25));
  const armsUp = positionLocal.y.greaterThan(0.7).select(beat.mul(0.18), float(0.0));
  m.positionNode = positionLocal.add(vec3(0, jump.add(armsUp), 0));
  return m;
}
