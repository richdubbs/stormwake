/**
 * CALDERA ABYSS lantern head: a squat iron cup, a faceted ember glass standing in it, thin iron bars up its corners and a wide
 * hooded cap, so a marker light reads as a lamp in a housing and never as a glowing tile. 30 triangles (20 on the lean presets,
 * which leave the bars and the soffit off). Build time only.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';

/** Heights and radii of the head at size 1 (m). */
export const LANTERN_SHAPE = { glassY: 0.36, glassR: 0.28, capR: 0.42, top: 0.92 } as const;

type V = [number, number, number];

const flat = (verts: number[]): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.computeVertexNormals();
  return g;
};

const ring = (n: number, k: number, r: number, y: number): V => {
  const a = (k / n) * Math.PI * 2;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
};

/** The glass: a four-sided drop, its lower tip down in the cup and its upper one up under the cap (there are hundreds). */
function glassShape(): THREE.BufferGeometry {
  const v: number[] = [];
  for (let k = 0; k < 4; k++) {
    const a = ring(4, k, LANTERN_SHAPE.glassR, 0.33);
    const b = ring(4, k + 1, LANTERN_SHAPE.glassR, 0.33);
    v.push(...a, ...b, 0, 0.02, 0);
    v.push(...b, ...a, 0, 0.82, 0);
  }
  return flat(v);
}

/** Cup, cap and (optionally) the four corner bars. */
function housingShape(bars: boolean): THREE.BufferGeometry {
  const v: number[] = [];
  for (let k = 0; k < 4; k++) {
    // the cup: a square funnel from its narrow foot up to the rim
    const a = ring(4, k, 0.17, 0);
    const b = ring(4, k + 1, 0.17, 0);
    const c = ring(4, k + 1, 0.33, 0.15);
    const d = ring(4, k, 0.33, 0.15);
    v.push(...a, ...c, ...b, ...a, ...d, ...c);
    // the cap: a low four-sided hood
    v.push(...ring(4, k, LANTERN_SHAPE.capR, 0.62), 0, LANTERN_SHAPE.top, 0, ...ring(4, k + 1, LANTERN_SHAPE.capR, 0.62));
  }
  if (bars) {
    // the hood's soffit (the cup stands on its post: its floor is never seen)
    const r = LANTERN_SHAPE.capR;
    v.push(...ring(4, 0, r, 0.62), ...ring(4, 1, r, 0.62), ...ring(4, 2, r, 0.62), ...ring(4, 0, r, 0.62), ...ring(4, 2, r, 0.62), ...ring(4, 3, r, 0.62));
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const R = 0.285;
      const w = 0.036;
      // one flat strap facing outward: its two edges lie across the radius
      const a: V = [c * R + s * w, 0.13, s * R - c * w];
      const b: V = [c * R - s * w, 0.13, s * R + c * w];
      const top: V = [b[0], 0.64, b[2]];
      const topA: V = [a[0], 0.64, a[2]];
      v.push(...a, ...top, ...b, ...a, ...topA, ...top);
    }
  }
  return flat(v);
}

let glass: THREE.BufferGeometry | null = null;
let caged: THREE.BufferGeometry | null = null;
let open: THREE.BufferGeometry | null = null;

/**
 * Set a lantern head with the underside of its cup at (x, y, z). `size` is its scale (1.2 is an edge post's lamp, about 1.1 m
 * tall with a glass about 0.6 m across). A face of the cap looks along the yaw, so the bars stand at the sides and not across
 * the middle of the light.
 */
export function cagedLantern(iron: GeoBuilder, light: GeoBuilder, x: number, y: number, z: number, size: number, yaw: number, full = true): void {
  glass ??= glassShape();
  caged ??= housingShape(true);
  open ??= housingShape(false);
  const m = xf(x, y, z, size, size, size, yaw + Math.PI / 4);
  iron.add(full ? caged : open, m);
  light.add(glass, m);
}
