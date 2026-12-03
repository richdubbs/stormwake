/**
 * Modelled objects of the flooded city, built from lofted cross-sections and small parts on the city material: containers, metro
 * cars, double-decker buses, cars, sampans, lamp masts, railings, trusses, lanterns and street figures. Every object is placed by
 * a base matrix (local +X right, +Y up, -Z forward) so the same model serves a static quay and a wreck that appears with a
 * catastrophe. Lights are emissive geometry handed in by the caller (`Glow`).
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import { ball, leanBox, L, local, type Draw, type LayerId, type PaintName } from './draw';

/** Where a model's lamps go: an emissive builder for (colour, intensity) near (x, z). */
export type Glow = (color: string, intensity: number, x: number, z: number) => GeoBuilder;

/** A base matrix: translate, yaw, pitch, roll. */
export function frame(x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 {
  return xf(x, y, z, 1, 1, 1, yaw, pitch, roll, new THREE.Matrix4()).clone();
}

const _v = new THREE.Vector3();
export function at(base: THREE.Matrix4, x: number, y: number, z: number): [number, number, number] {
  _v.set(x, y, z).applyMatrix4(base);
  return [_v.x, _v.y, _v.z];
}

/** Box of a model: centre and size in the model's frame. */
export function part(draw: Draw, base: THREE.Matrix4, layer: LayerId, paint: PaintName, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
  draw.boxM(layer, paint, local(base, x, y, z, sx, sy, sz, yaw, pitch, roll));
}

/** A lamp of a model: an emissive box in the model's frame. */
export function lamp(glow: Glow, base: THREE.Matrix4, color: string, intensity: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void {
  const m = local(base, x, y, z, sx, sy, sz, yaw, pitch, roll);
  leanBox(glow(color, intensity, m.elements[12]!, m.elements[14]!), m);
}

/** A square member between two points of the model's frame. */
export function member(draw: Draw, base: THREE.Matrix4, layer: LayerId, paint: PaintName, a: readonly [number, number, number], b: readonly [number, number, number], w: number, h = w): void {
  const p = at(base, a[0], a[1], a[2]); const q = at(base, b[0], b[1], b[2]);
  draw.beam(layer, paint, p[0], p[1], p[2], q[0], q[1], q[2], w, h);
}

export interface Section { z: number; pts: ReadonlyArray<readonly [number, number]> }

/**
 * A lofted shell: cross-sections (x, y profiles of equal point count) along the model's Z. The front faces point away from the
 * profile's own centre. UVs: u = metres along Z, v = metres round the profile (plus v0).
 */
export function loft(draw: Draw, base: THREE.Matrix4, layer: LayerId, paint: PaintName, sections: readonly Section[], v0 = 0, vScale = 1, u0 = 0): void {
  const rows = sections.length; const cols = sections[0]!.pts.length;
  const pts = new Float32Array(rows * cols * 3);
  const vs = new Float32Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    let acc = 0;
    for (let j = 0; j < cols; j++) {
      const p = sections[i]!.pts[j]!;
      if (j > 0) { const q = sections[i]!.pts[j - 1]!; acc += Math.hypot(p[0] - q[0], p[1] - q[1]); }
      const k = (i * cols + j) * 3;
      pts[k] = p[0]; pts[k + 1] = p[1]; pts[k + 2] = sections[i]!.z;
      vs[i * cols + j] = v0 + acc * vScale;
    }
  }
  // outward test at the middle of the loft: (col direction) x (row direction) against the radial direction of the section
  const i = Math.min(rows - 2, rows >> 1); const j = Math.max(0, Math.min(cols - 2, cols >> 1));
  const P = (a: number, b: number): [number, number, number] => { const k = (a * cols + b) * 3; return [pts[k]!, pts[k + 1]!, pts[k + 2]!]; };
  const o = P(i, j); const c = P(i, j + 1); const r = P(i + 1, j);
  const ex = c[0] - o[0]; const ey = c[1] - o[1]; const ez = c[2] - o[2];
  const fx = r[0] - o[0]; const fy = r[1] - o[1]; const fz = r[2] - o[2];
  const nx = ey * fz - ez * fy; const ny = ez * fx - ex * fz;
  let mx = 0; let my = 0; for (const p of sections[i]!.pts) { mx += p[0] / cols; my += p[1] / cols; }
  const flip = nx * ((o[0] + c[0]) / 2 - mx) + ny * ((o[1] + c[1]) / 2 - my) < 0;
  const centre = at(base, 0, 0, sections[i]!.z);
  const g = draw.at(layer, paint, centre[0], centre[2]);
  g.grid(rows, cols, pts, { flip }, base);
  const raw = g.raw();
  const first = raw.vertices - rows * cols;
  for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) {
    const n = (first + a * cols + b) * 2;
    raw.uv[n] = u0 + sections[a]!.z; raw.uv[n + 1] = vs[a * cols + b]!;
  }
}

/** A flat end plate of a loft: the profile extruded `depth` along Z at z. */
export function plate(draw: Draw, base: THREE.Matrix4, layer: LayerId, paint: PaintName, pts: ReadonlyArray<readonly [number, number]>, z: number, depth: number): void {
  const flat: number[] = [];
  for (const p of pts) flat.push(p[0], p[1]);
  const c = at(base, 0, 0, z);
  draw.at(layer, paint, c[0], c[2]).prism(local(base, 0, 0, z), flat, depth);
}

/**
 * The closed end of a loft of a `bodyProfile` at z, facing `dir` along Z: the two flanks of the profile laddered across, fourteen
 * triangles in place of the sixty of an extruded plate (whose rim only ever lay inside the loft).
 */
export function cap(draw: Draw, base: THREE.Matrix4, layer: LayerId, paint: PaintName, pts: ReadonlyArray<readonly [number, number]>, z: number, dir: 1 | -1): void {
  const n = 8;
  const flat = new Float32Array(n * 2 * 3);
  for (let i = 0; i < n; i++) {
    // the crown is one point of the profile: its two copies stand a hair apart so no triangle is empty
    const r = pts[i]!; const l = pts[i === n - 1 ? i : 2 * (n - 1) - i]!;
    const nudge = i === n - 1 ? 0.01 : 0;
    flat.set([r[0] + nudge, r[1], z], i * 3);
    flat.set([l[0] - nudge, l[1], z], (n + i) * 3);
  }
  const c = at(base, 0, 0, z);
  draw.at(layer, paint, c[0], c[2]).grid(2, n, flat, { flip: dir < 0 }, base);
}

/** A rectangle in the model's frame: corners a (bottom left), b (bottom right), c (top left), d (top right) seen from `face`. */
export function face(draw: Draw, base: THREE.Matrix4, layer: LayerId, paint: PaintName, a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number], d: readonly [number, number, number], normal: readonly [number, number, number], uv: readonly [number, number, number, number]): void {
  const n = new THREE.Vector3(...normal).transformDirection(base);
  draw.quad(layer, paint, at(base, ...a), at(base, ...b), at(base, ...c), at(base, ...d), [n.x, n.y, n.z], uv);
}

// ───────────────────────────── containers ─────────────────────────────

export const CONTAINER = { w: 2.44, h: 2.6, len: 12.2 } as const;
export const CONTAINER_PAINTS: readonly PaintName[] = ['red', 'blue', 'green', 'orange', 'grey', 'yellow', 'rust', 'blue', 'red', 'white'];

/** A shipping container, long axis along the model's Z, standing on the base: corrugated sides, barred doors, ribbed roof. */
export function container(draw: Draw, base: THREE.Matrix4, paint: PaintName, len: number = CONTAINER.len, shift = 0, sides = true): void {
  const w = CONTAINER.w / 2; const h = CONTAINER.h; const l = len / 2;
  if (sides) {
    face(draw, base, L.container, paint, [w, 0, l], [w, 0, -l], [w, h, l], [w, h, -l], [1, 0, 0], [shift, 0, shift + 12.2, 2.6]);
    face(draw, base, L.container, paint, [-w, 0, -l], [-w, 0, l], [-w, h, -l], [-w, h, l], [-1, 0, 0], [shift + 3, 0, shift + 15.2, 2.6]);
  }
  face(draw, base, L.containerEnd, paint, [-w, 0, l], [w, 0, l], [-w, h, l], [w, h, l], [0, 0, 1], [0, 0, 2.44, 2.6]);
  face(draw, base, L.containerEnd, paint, [w, 0, -l], [-w, 0, -l], [w, h, -l], [-w, h, -l], [0, 0, -1], [0, 0, 2.44, 2.6]);
  face(draw, base, L.corrugated, paint, [-w, h, l], [w, h, l], [-w, h, -l], [w, h, -l], [0, 1, 0], [0, 0, 2.44, len]);
}

// ───────────────────────────── road and rail vehicles ─────────────────────────────

/** Profile of a rounded vehicle body of half width w from y0 to y1 with a curved roof of radius `r`. */
export function bodyProfile(w: number, y0: number, y1: number, r: number): Array<readonly [number, number]> {
  const pts: Array<readonly [number, number]> = [[w * 0.9, y0], [w, y0 + 0.3], [w, y1 - r]];
  for (let i = 1; i <= 3; i++) { const a = (i / 4) * (Math.PI / 2); pts.push([w - r + Math.cos(a) * r, y1 - r + Math.sin(a) * r]); }
  pts.push([w - r, y1], [0, y1 + 0.12], [-(w - r), y1]);
  for (let i = 3; i >= 1; i--) { const a = (i / 4) * (Math.PI / 2); pts.push([-(w - r + Math.cos(a) * r), y1 - r + Math.sin(a) * r]); }
  pts.push([-w, y1 - r], [-w, y0 + 0.3], [-w * 0.9, y0], [w * 0.9, y0]);
  return pts;
}

export interface CarOptions { len: number; paint: PaintName; stripe: PaintName; lit: boolean; head: boolean; crumple?: number; seed?: number; empty?: boolean }

/**
 * A metro car, floor at the base's y = 0, nose toward -Z: curved silver roof, a framed window row with sliding doors, a livery
 * stripe, end plates with a cab window and headlamps (the head car), bogies with wheels, a coupler and roof gear.
 */
export function metroCar(draw: Draw, glow: Glow, base: THREE.Matrix4, o: CarOptions): void {
  const w = 1.45; const y0 = 0.62; const y1 = 3.7; const h = o.len / 2;
  const prof = bodyProfile(w, y0, y1, 0.75);
  const c = o.crumple ?? 0;
  const seed = o.seed ?? 1;
  const jag = (i: number): number => (Math.sin(seed * 12.9 + i * 78.2) * 0.5 + 0.5);
  const sections: Section[] = [];
  const zs = c > 0 ? [-h, -h * 0.62, -h * 0.2, h * 0.2, h * 0.66, h] : [-h, h];
  zs.forEach((z, k) => {
    const bend = c > 0 && (k === zs.length - 1 || k === zs.length - 2) ? c * (k === zs.length - 1 ? 1 : 0.35) : 0;
    sections.push({ z, pts: prof.map((p, i) => [p[0] * (1 - bend * 0.5 * jag(i + k)), y0 + (p[1] - y0) * (1 - bend * 0.55 * jag(i * 3 + k))] as const) });
  });
  loft(draw, base, L.hull, o.paint, sections, 0.3);
  cap(draw, base, L.plain, o.paint, prof, -h, -1);
  if (c === 0) cap(draw, base, L.plain, o.paint, prof, h, 1);
  // windows, doors, stripe on both flanks (crumpled cars keep them on the sound half)
  const zb = c > 0 ? h * 0.15 : h - 0.35;
  // an evacuated car shows only the upper panes of its windows: nobody sits behind the glass of a wreck
  const [va, vb] = o.empty ? [1.17, 1.54] : [0.42, 1.74];
  for (const s of [-1, 1] as const) {
    const x = s * (w + 0.025);
    const z0 = -h + 0.35;
    face(draw, base, L.carWindows, o.lit ? 'silver' : 'wet', [x, 1.35, s > 0 ? zb : z0], [x, 1.35, s > 0 ? z0 : zb], [x, 3.0, s > 0 ? zb : z0], [x, 3.0, s > 0 ? z0 : zb], [s, 0, 0], [0, va, zb - z0, vb]);
    part(draw, base, L.plain, o.stripe, s * (w + 0.02), 1.08, (z0 + zb) / 2, 0.06, 0.34, zb - z0);
    for (let z = z0 + 2.4; z < zb - 1; z += 4.6) {
      part(draw, base, L.plain, 'steel', s * (w + 0.04), 1.98, z, 0.07, 2.35, 1.36);
      face(draw, base, L.carWindows, o.lit ? 'silver' : 'wet', [s * (w + 0.085), 1.85, z + s * 0.55], [s * (w + 0.085), 1.85, z - s * 0.55], [s * (w + 0.085), 2.95, z + s * 0.55], [s * (w + 0.085), 2.95, z - s * 0.55], [s, 0, 0], [2.3, o.empty ? va : 0.55, 3.5, o.empty ? vb : 1.65]);
      part(draw, base, L.plain, 'black', s * (w + 0.09), 1.98, z, 0.02, 2.35, 0.06);
    }
  }
  // roof gear and underframe
  for (let z = -h + 2.5; z < (c > 0 ? 0 : h - 2); z += 4.4) part(draw, base, L.corrugated, 'grey', 0, y1 + 0.22, z, 1.5, 0.28, 2.4);
  part(draw, base, L.plain, 'black', 0, 0.5, 0, 2.2, 0.28, o.len - 1.2);
  for (const z of [-h + 2.1, h - 2.1]) {
    part(draw, base, L.plain, 'black', 0, 0.22, z, 2.5, 0.34, 2.9);
    for (const s of [-1, 1]) for (const dz of [-0.85, 0.85]) draw.at(L.plain, 'steel', at(base, s * 1.26, 0.18, z + dz)[0], at(base, s * 1.26, 0.18, z + dz)[2]).cyl(local(base, s * 1.26, 0.2, z + dz, 1, 1, 1, 0, 0, s * Math.PI / 2), 0.46, 0.46, 0.2, 8, 'bottom');
  }
  part(draw, base, L.plain, 'steel', 0, 0.62, -h - 0.35, 0.34, 0.24, 0.7);
  if (o.head) {
    face(draw, base, L.carWindows, 'silver', [1.0, 1.9, -h - 0.04], [-1.0, 1.9, -h - 0.04], [1.0, 3.05, -h - 0.04], [-1.0, 3.05, -h - 0.04], [0, 0, -1], [0.3, o.empty ? va : 0.55, 2.3, o.empty ? vb : 1.68]);
    part(draw, base, L.plain, o.stripe, 0, 1.32, -h - 0.04, 2.8, 0.5, 0.08);
    for (const s of [-1, 1]) lamp(glow, base, '#fff2d8', 4.2, s * 0.92, 1.34, -h - 0.1, 0.42, 0.24, 0.08);
    lamp(glow, base, '#ffb23a', 2.6, 0, 3.34, -h - 0.06, 1.1, 0.2, 0.06);
  } else {
    part(draw, base, L.plain, 'black', 0, 2.1, -h - 0.03, 1.2, 2.2, 0.06);
    for (const s of [-1, 1]) lamp(glow, base, '#ff2a2a', 2.6, s * 1.05, 1.3, -h - 0.08, 0.2, 0.2, 0.06);
  }
}

export interface BusOptions { paint: PaintName; trim: PaintName; decks: 1 | 2; lit: boolean; seed: number }

/**
 * A double-decker (or tour) bus, wheels on the base's y = 0, nose toward -Z, 10.6 m long: rounded roof, framed window rows lit
 * from inside, a route blind over the windscreen, mirrors, a cream waist band, wheels in arches, head and tail lamps.
 */
export function bus(draw: Draw, glow: Glow, base: THREE.Matrix4, o: BusOptions): void {
  const len = 10.6; const h = len / 2; const w = 1.27;
  const top = o.decks === 2 ? 4.45 : 3.25;
  const prof = bodyProfile(w, 0.5, top, 0.5);
  loft(draw, base, L.hull, o.paint, [{ z: -h + 0.35, pts: prof }, { z: h - 0.15, pts: prof }], 0.2);
  const nose = prof.map((p) => [p[0] * 0.9, 0.5 + (p[1] - 0.5) * 0.95] as const);
  loft(draw, base, L.hull, o.paint, [{ z: -h, pts: nose }, { z: -h + 0.35, pts: prof }], 0.2);
  cap(draw, base, L.plain, o.paint, nose, -h, -1);
  cap(draw, base, L.plain, o.paint, prof, h - 0.15, 1);
  const rows: Array<[number, number]> = o.decks === 2 ? [[1.45, 2.4], [3.05, 3.95]] : [[1.5, 2.65]];
  for (const [a, b] of rows) {
    for (const s of [-1, 1] as const) {
      const x = s * (w + 0.025);
      face(draw, base, L.carWindows, o.lit ? 'cream' : 'wet', [x, a, s > 0 ? h - 0.5 : -h + 0.7], [x, a, s > 0 ? -h + 0.7 : h - 0.5], [x, b, s > 0 ? h - 0.5 : -h + 0.7], [x, b, s > 0 ? -h + 0.7 : h - 0.5], [s, 0, 0], [o.seed % 5, 0.52, (o.seed % 5) + 11.6, 1.66]);
    }
    face(draw, base, L.carWindows, 'cream', [0.98, a, -h - 0.02], [-0.98, a, -h - 0.02], [0.98, b, -h - 0.02], [-0.98, b, -h - 0.02], [0, 0, -1], [o.seed % 3, 0.55, (o.seed % 3) + 1.9, 1.68]);
    face(draw, base, L.carWindows, 'cream', [-0.95, a, h - 0.12], [0.95, a, h - 0.12], [-0.95, b, h - 0.12], [0.95, b, h - 0.12], [0, 0, 1], [1, 0.55, 2.9, 1.68]);
  }
  for (const s of [-1, 1]) {
    part(draw, base, L.plain, o.trim, s * (w + 0.015), o.decks === 2 ? 2.72 : 1.18, 0.15, 0.05, 0.4, len - 0.9);
    for (const z of [-h + 1.9, h - 2.1]) {
      draw.at(L.plain, 'black', at(base, s * w, 0.5, z)[0], at(base, s * w, 0.5, z)[2]).cyl(local(base, s * (w - 0.14), 0.5, z, 1, 1, 1, 0, 0, -s * Math.PI / 2), 0.55, 0.55, 0.28, draw.lite ? 6 : 8, 'top');
      if (!draw.lite) draw.at(L.plain, 'silver', at(base, s * w, 0.5, z)[0], at(base, s * w, 0.5, z)[2]).cyl(local(base, s * (w + 0.1), 0.5, z, 1, 1, 1, 0, 0, -s * Math.PI / 2), 0.24, 0.24, 0.08, 6, 'top');
    }
    if (!draw.lite) {
      member(draw, base, L.plain, 'black', [s * w, 2.5, -h + 0.1], [s * (w + 0.42), 2.2, -h - 0.4], 0.08);
      part(draw, base, L.plain, 'black', s * (w + 0.45), 2.0, -h - 0.42, 0.18, 0.46, 0.12);
    }
    // marker lamps along the roof edge and the lit waist line: the silhouette of a bus against a dark wall
    lamp(glow, base, '#ffb23a', 2.2, s * (w - 0.14), top + 0.03, 0.1, 0.07, 0.07, len - 1.3);
    lamp(glow, base, '#ffe6c0', 1.1, s * (w + 0.055), o.decks === 2 ? 2.52 : 1.38, 0.15, 0.03, 0.05, len - 1.1);
    if (!draw.lite) for (const z of [-h + 1.9, h - 2.1]) lamp(glow, base, '#ffb23a', 2.0, s * (w + 0.07), 1.14, z, 0.05, 0.1, 0.5);
    lamp(glow, base, '#fff0d0', 4.0, s * 0.86, 0.92, -h - 0.06, 0.36, 0.24, 0.06);
    lamp(glow, base, '#ff2a2a', 2.8, s * 1.0, 1.05, h - 0.1, 0.22, 0.34, 0.06);
  }
  // the route blind: a dark box with glyphs
  const blindY = o.decks === 2 ? 2.5 : 2.74;
  part(draw, base, L.plain, 'black', 0, blindY + 0.24, -h - 0.03, 2.0, 0.5, 0.06);
  face(draw, base, L.signs, 'neonAmber', [0.9, blindY + 0.03, -h - 0.07], [-0.9, blindY + 0.03, -h - 0.07], [0.9, blindY + 0.47, -h - 0.07], [-0.9, blindY + 0.47, -h - 0.07], [0, 0, -1], [o.seed % 4, o.seed % 4, (o.seed % 4) + 4, (o.seed % 4) + 1]);
  part(draw, base, L.plain, 'black', 0, 0.55, 0, 2.3, 0.2, len - 0.8);
}

/** A small car (taxi, van), wheels on the base's y = 0, nose toward -Z, 4.4 m long. */
export function car(draw: Draw, glow: Glow, base: THREE.Matrix4, paint: PaintName, van = false): void {
  const lower = bodyProfile(0.9, 0.3, 0.98, 0.22);
  loft(draw, base, L.plain, paint, [{ z: -2.2, pts: lower }, { z: 2.2, pts: lower }]);
  cap(draw, base, L.plain, paint, lower, -2.2, -1); cap(draw, base, L.plain, paint, lower, 2.2, 1);
  const cabin = bodyProfile(0.82, 0.95, van ? 2.05 : 1.55, 0.26);
  const front = cabin.map((p) => [p[0] * 0.96, p[1] > 1 ? 1 + (p[1] - 1) * 0.1 : p[1]] as const);
  loft(draw, base, L.carWindows, van ? paint : 'slate', [{ z: van ? -1.9 : -1.15, pts: front }, { z: van ? -1.35 : -0.5, pts: cabin }, { z: van ? 2.1 : 1.05, pts: cabin }, { z: van ? 2.18 : 1.65, pts: front }], 0.2, 0.55);
  for (const s of [-1, 1]) {
    for (const z of [-1.42, 1.42]) draw.at(L.plain, 'black', at(base, s, 0.34, z)[0], at(base, s, 0.34, z)[2]).cyl(local(base, s * 0.74, 0.34, z, 1, 1, 1, 0, 0, -s * Math.PI / 2), 0.34, 0.34, 0.22, draw.lite ? 6 : 8, 'top');
    lamp(glow, base, '#fff0d0', 3.6, s * 0.6, 0.72, -2.22, 0.3, 0.16, 0.05);
    lamp(glow, base, '#ff2a2a', 2.6, s * 0.62, 0.74, 2.22, 0.28, 0.18, 0.05);
  }
}

/**
 * A wooden sampan, waterline at the base's y = 0, bow toward -Z: a lofted plank hull with a raised stern, gunwale strakes, a
 * hooped awning of tarpaulin, crates, a lantern on a pole and a long oar.
 */
export function sampan(draw: Draw, glow: Glow, base: THREE.Matrix4, len: number, paint: PaintName = 'timber', seed = 1): void {
  const h = len / 2; const w = len * 0.17;
  const sec = (z: number, k: number, lift: number, deep: number): Section => ({
    z, pts: [[w * k, 0.62 + lift], [w * k * 0.92, 0.2 + lift * 0.5], [w * k * 0.55, -deep], [0, -deep - 0.12], [-w * k * 0.55, -deep], [-w * k * 0.92, 0.2 + lift * 0.5], [-w * k, 0.62 + lift]],
  });
  loft(draw, base, L.planks, paint, [sec(-h, 0.12, 0.62, -0.2), sec(-h * 0.7, 0.72, 0.2, 0.25), sec(-h * 0.2, 1, 0, 0.4), sec(h * 0.45, 0.96, 0.02, 0.4), sec(h * 0.85, 0.7, 0.28, 0.2), sec(h, 0.5, 0.55, -0.1)], 0, 1);
  // the deck inside and the strakes
  part(draw, base, L.planks, 'bamboo', 0, 0.26, 0.1, w * 1.66, 0.08, len * 0.76);
  for (const s of [-1, 1]) {
    member(draw, base, L.planks, 'brick', [s * w * 0.12, 1.24, -h], [s * w * 0.72, 0.84, -h * 0.7], 0.14);
    member(draw, base, L.planks, 'brick', [s * w * 0.72, 0.84, -h * 0.7], [s * w, 0.65, -h * 0.2], 0.14);
    member(draw, base, L.planks, 'brick', [s * w, 0.65, -h * 0.2], [s * w * 0.96, 0.66, h * 0.45], 0.14);
    member(draw, base, L.planks, 'brick', [s * w * 0.96, 0.66, h * 0.45], [s * w * 0.5, 1.18, h], 0.14);
  }
  plate(draw, base, L.planks, paint, [[w * 0.5, 1.15], [w * 0.28, 0.1], [-w * 0.28, 0.1], [-w * 0.5, 1.15]], h - 0.06, 0.1);
  // the awning: three hoops of tarpaulin
  const hoop: Array<readonly [number, number]> = [];
  const arc = draw.lite ? 5 : 8;
  for (let i = 0; i <= arc; i++) { const a = (i / arc) * Math.PI; hoop.push([Math.cos(a) * w * 0.86, 0.62 + Math.sin(a) * w * 1.05]); }
  loft(draw, base, L.awning, seed % 2 ? 'blue' : 'olive', [{ z: -h * 0.12, pts: hoop }, { z: h * 0.46, pts: hoop }]);
  for (const z of draw.lite ? [-h * 0.12, h * 0.46] : [-h * 0.12, h * 0.17, h * 0.46]) for (let i = 0; i < arc; i++) member(draw, base, L.planks, 'bamboo', [hoop[i]![0] * 1.03, hoop[i]![1] * 1.0 + 0.03, z], [hoop[i + 1]![0] * 1.03, hoop[i + 1]![1] + 0.03, z], 0.07);
  part(draw, base, L.planks, 'timber', w * 0.3, 0.55, -h * 0.4, 0.6, 0.5, 0.6, 0.3);
  part(draw, base, L.planks, 'rust', -w * 0.34, 0.48, -h * 0.52, 0.5, 0.36, 0.5, -0.2);
  member(draw, base, L.planks, 'bamboo', [0, 0.3, -h * 0.74], [0, 2.1, -h * 0.74], 0.07);
  lantern(glow, draw, ...at(base, 0, 2.0, -h * 0.74), '#ff5a2a', 0.26);
  member(draw, base, L.planks, 'bamboo', [w * 0.8, 1.2, h * 0.66], [w * 2.0, -0.2, h * 1.16], 0.09);
  lamp(glow, base, '#ffd38a', 2.4, 0, 1.0, h * 0.2, 0.5, 0.1, 0.1);
}

/**
 * A lit barrel of `seg` sides: three rings, the middle one of radius r, the ends drawn in to END of it, `ry` above and below the
 * centre. Four triangles a side (the caps of a lantern, or the water of a lamp's own glare, cover the small open ends).
 */
export function barrel(b: GeoBuilder, x: number, y: number, z: number, r: number, ry: number, seg = 6): void {
  const END = 0.42;
  const pts: number[] = [];
  for (const [h, k] of [[-ry, END], [0, 1], [ry, END]] as const) {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pts.push(x + Math.cos(a) * r * k, y + h, z + Math.sin(a) * r * k);
    }
  }
  b.grid(3, seg + 1, pts, { closeCols: true, flip: true });
}

/** The cheapest lit bulb: an octahedron, eight triangles and closed (a four-sided barrel takes sixteen). */
const EIGHT = new THREE.OctahedronGeometry(1, 0);

export function gem(b: GeoBuilder, x: number, y: number, z: number, r: number, ry: number): void {
  b.add(EIGHT, new THREE.Matrix4().makeScale(r * 1.12, ry * 1.12, r * 1.12).setPosition(x, y, z));
}

/** The profile of a paper lantern: [height, width] as shares of its radius. */
const PAPER: ReadonlyArray<readonly [number, number]> = [[-0.98, 0.5], [-0.5, 0.94], [0.5, 0.94], [0.98, 0.5]];

/**
 * A paper lantern: a rounded paper body with a dark band round it, wide dark caps and a tassel, no two quite the same size. The
 * light is held down so that the ribs and caps survive the bloom (a bright uniform barrel reads as a flat hexagon).
 */
export function lantern(glow: Glow, draw: Draw, x: number, y: number, z: number, color: string, r: number, caps = true, band = false): void {
  const h = Math.sin(x * 12.9898 + z * 78.233 + y * 3.1) * 43758.5453;
  const R = r * (0.84 + 0.34 * (h - Math.floor(h)));
  if (!caps || draw.lite) {
    if (draw.lite === 2) gem(glow(color, 1.6, x, z), x, y, z, R, R * 1.04);
    else barrel(glow(color, 1.6, x, z), x, y, z, R, R * 1.04, draw.lite ? 4 : 5);
    // `band`: a cheap lantern that hangs at a hull's length keeps its dark middle ring (a bare lit barrel reads as a flat hexagon)
    if (band && !draw.lite) draw.cyl(L.plain, 'black', x, y - R * 0.09, z, R * 1.01, R * 1.01, R * 0.18, 6, 'none');
    return;
  }
  const seg = 6;
  const pts: number[] = [];
  for (const [py, k] of PAPER) for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; pts.push(x + Math.cos(a) * R * k, y + py * R, z + Math.sin(a) * R * k); }
  glow(color, 1.6, x, z).grid(PAPER.length, seg + 1, pts, { closeCols: true, flip: true });
  draw.cyl(L.plain, 'black', x, y - R * 0.06, z, R * 0.99, R * 0.99, R * 0.1, seg, 'none');
  draw.cyl(L.plain, 'black', x, y + R * 0.86, z, R * 0.6, R * 0.42, R * 0.34, seg, 'top');
  draw.cyl(L.plain, 'black', x, y - R * 1.2, z, R * 0.42, R * 0.6, R * 0.34, seg, 'none');
  draw.cyl(L.plain, 'craneYellow', x, y - R * 1.85, z, R * 0.17, R * 0.06, R * 0.66, 4, 'none');
}

/** A sagging line from a to b hung with `n` lanterns under it. */
export function lanternString(glow: Glow, draw: Draw, a: readonly [number, number, number], b: readonly [number, number, number], sag: number, n: number, colours: readonly string[], r = 0.32, caps = true): void {
  const P = (t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  const segs = 5;
  for (let i = 0; i < segs; i++) { const p = P(i / segs); const q = P((i + 1) / segs); draw.beam(L.plain, 'black', p[0], p[1], p[2], q[0], q[1], q[2], 0.05); }
  for (let k = 0; k < n; k++) {
    const p = P((k + 0.5) / n);
    lantern(glow, draw, p[0], p[1] - r * 1.5, p[2], colours[k % colours.length]!, r, caps);
  }
}

/** A street or quay lamp: a tapered mast, an arm toward (dx, dz) and a lit head with its glass. */
export function lampMast(glow: Glow, draw: Draw, x: number, y: number, z: number, h: number, dx: number, dz: number, color: string, reach = 1.3): void {
  draw.cyl(L.plain, 'steel', x, y, z, 0.17, 0.09, h, 6, 'none');
  draw.beam(L.plain, 'steel', x, y + h - 0.1, z, x + dx * reach, y + h + 0.12, z + dz * reach, 0.1);
  const hx = x + dx * (reach + 0.25); const hz = z + dz * (reach + 0.25);
  draw.box(L.plain, 'black', hx, y + h + 0.16, hz, 0.62, 0.2, 0.62, Math.atan2(-dx, -dz));
  ball(glow(color, 3.4, hx, hz), draw.lite, hx, y + h + 0.02, hz, 0.3, 0.16, 0.3, 7, 3);
}

/** A railing along a polyline of bottom points: posts, a hand rail and a mid rail. */
export function railing(draw: Draw, pts: ReadonlyArray<readonly [number, number, number]>, h = 1.05, paint: PaintName = 'steel', t = 0.09): void {
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    draw.box(L.plain, paint, p[0], p[1] + h / 2, p[2], t, h, t);
    if (i === 0) continue;
    const q = pts[i - 1]!;
    for (const y of draw.lite ? [h] : [h, h * 0.55]) draw.beam(L.plain, paint, q[0], q[1] + y, q[2], p[0], p[1] + y, p[2], t * 0.85);
  }
}

/** A lattice girder between two points: four chords and a zig-zag web. */
export function truss(draw: Draw, a: readonly [number, number, number], b: readonly [number, number, number], depth: number, width: number, bays: number, paint: PaintName, t = 0.22): void {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const dz = b[2] - a[2];
  const len = Math.hypot(dx, dz) || 1;
  const sx = (-dz / len) * width / 2; const sz = (dx / len) * width / 2;
  const P = (k: number, up: number, side: number): [number, number, number] => [a[0] + dx * k + sx * side, a[1] + dy * k + depth * up, a[2] + dz * k + sz * side];
  for (const side of [-1, 1]) {
    for (const up of [0, 1]) { const p = P(0, up, side); const q = P(1, up, side); draw.beam(L.plain, paint, p[0], p[1], p[2], q[0], q[1], q[2], t * 1.35); }
    for (let i = 0; i <= bays; i++) {
      const p = P(i / bays, 0, side); const q = P(i / bays, 1, side);
      draw.beam(L.plain, paint, p[0], p[1], p[2], q[0], q[1], q[2], t * 0.8);
      if (i === bays) continue;
      const r = P((i + 1) / bays, i % 2 ? 0 : 1, side); const s = i % 2 ? q : p;
      draw.beam(L.plain, paint, s[0], s[1], s[2], r[0], r[1], r[2], t * 0.7);
    }
  }
  for (let i = 0; i <= bays; i += 2) for (const up of [0, 1]) { const p = P(i / bays, up, -1); const q = P(i / bays, up, 1); draw.beam(L.plain, paint, p[0], p[1], p[2], q[0], q[1], q[2], t * 0.7); }
}
