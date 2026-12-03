/**
 * KOWLOON'S OWN START / FINISH STRUCTURES (opt-in from ../../dynamic/startGantry.ts, which keeps all the logic: lamp states, the
 * strobe uniform, the lights). Instead of a concrete portal with full-width lit bars, candy-striped hoops standing in the water
 * and a black slab with five holes in it:
 *
 *   finish   concrete piers carrying lattice towers, a shallow arched truss from head to head, a framed lit banner with the
 *            checker above and below the course's name board, hooded floodlights, short separate tubes under the truss
 *   hoops    each approach hoop is a steel lattice arch on concrete piers with one thin tube inside it
 *   start    an open truss on two lattice piers; the five start lamps each in a drum housing of their own, with a bezel ring,
 *            a visor and red glass that is seen even when the lamp is off
 */
import * as THREE from 'three/webgpu';
import { float, fract, length, smoothstep, uv, vec3 } from 'three/tsl';
import type { BuildContext } from '../../kit/types';
import { latticeArch, type LocalFrame } from '../../dynamic/gateKit';
import type { Owner } from '../../dynamic/gameplayKit';
import { L, staticDraw, type Draw, type P3, type PaintName } from '../city/draw';

/** The glass of a start lamp that is off: near black, its LED field only just seen (a lit red here read as lamps still on). */
export const KOWLOON_LAMP_OFF = new THREE.Color(0.012, 0.0042, 0.0055);
/** Radius and bulge of a start lamp's lens, m. */
const LENS_R = 1.12;
const LENS_BULGE = 0.3;

/** The domed lens of a Kowloon start lamp, facing +Z, its uv the disc seen from the front. */
export function kowloonLampLens(): THREE.BufferGeometry {
  const RINGS = 6; const SEG = 32;
  const pos: number[] = [0, 0, LENS_BULGE]; const tex: number[] = [0.5, 0.5]; const idx: number[] = [];
  for (let j = 1; j <= RINGS; j++) {
    const r = j / RINGS;
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      pos.push(Math.cos(a) * r * LENS_R, Math.sin(a) * r * LENS_R, LENS_BULGE * (1 - r * r));
      tex.push(0.5 + Math.cos(a) * r * 0.5, 0.5 + Math.sin(a) * r * 0.5);
    }
  }
  for (let i = 0; i < SEG; i++) idx.push(0, 1 + i, 1 + ((i + 1) % SEG));
  for (let j = 1; j < RINGS; j++) {
    const a = 1 + (j - 1) * SEG; const b = 1 + j * SEG;
    for (let i = 0; i < SEG; i++) { const n = (i + 1) % SEG; idx.push(a + i, b + i, b + n, a + i, b + n, a + n); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** The light of a lens (the instance colour tints it): a field of LEDs, hot in the middle, falling away to a dark rim. */
export function kowloonLampNode() {
  const p = uv().sub(0.5).mul(2);
  const r = length(p);
  const led = float(1).sub(smoothstep(0.27, 0.47, length(fract(p.mul(6.5)).sub(0.5))));
  const hot = float(1).sub(smoothstep(0, 0.52, r)).mul(0.85).add(float(1).sub(smoothstep(0.3, 1, r)).mul(0.6)).add(0.22);
  const inside = float(1).sub(smoothstep(0.84, 0.96, r));
  return vec3(led.mul(0.78).add(0.24).mul(hot).mul(inside).mul(3.1).add(0.08));
}
export const KOWLOON_HOOP = { color: '#8fe9ff', tube: 0.13 } as const;

interface Kit { ctx: BuildContext; draw: Draw; lf: LocalFrame; at(x: number, y: number, z: number): P3 }

function kitOf(ctx: BuildContext, lf: LocalFrame): Kit {
  return { ctx, draw: staticDraw(ctx), lf, at: (x, y, z) => { const v = lf.world(x, y, z, new THREE.Vector3()); return [v.x, v.y, v.z]; } };
}
const beam = (k: Kit, a: P3, b: P3, w: number, paint: PaintName = 'steel'): void => k.draw.beam(L.plain, paint, a[0], a[1], a[2], b[0], b[1], b[2], w);
const box = (k: Kit, x: number, y: number, z: number, sx: number, sy: number, sz: number, paint: PaintName = 'steel', layer: (typeof L)[keyof typeof L] = L.plain): void => {
  const p = k.at(x, y, z); k.draw.box(layer, paint, p[0], p[1], p[2], sx, sy, sz, k.lf.yaw);
};
const glow = (k: Kit, color: string, intensity: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, roll = 0): void => {
  k.ctx.kit.emissive(color, intensity, k.lf.x, k.lf.z).box(k.lf.xf(x, y, z, sx, sy, sz, 0, 0, roll));
};

/** A concrete pier with a hazard band, rounded cutwaters and a bollard lamp, standing in the water at local (x, base). */
function pier(k: Kit, x: number, base: number, w: number, d: number, h: number, lampColor: string): void {
  box(k, x, base + (h - 3) / 2, 0, w, h + 3, d, 'concrete');
  box(k, x, base + 0.55, 0, w + 0.18, 0.5, d + 0.18, 'concrete', L.hazard);
  box(k, x, base + h + 0.18, 0, w + 0.5, 0.36, d + 0.5, 'concreteWarm');
  for (const z of [-d / 2, d / 2]) { const p = k.at(x, base - 3, z); k.draw.cyl(L.plain, 'concrete', p[0], p[1], p[2], w * 0.36, w * 0.36, h + 2.2, 8, 'top'); }
  for (const dz of [-d / 2 - 0.1, d / 2 + 0.1]) glow(k, lampColor, 2.6, x, base + h - 0.6, dz * 1.28, 0.7, 0.24, 0.16);
}

/** A four-post lattice tower between two heights. */
function tower(k: Kit, x: number, y0: number, y1: number, half: number, paint: PaintName): void {
  for (const dx of [-half, half]) for (const dz of [-half, half]) beam(k, k.at(x + dx, y0, dz), k.at(x + dx, y1, dz), 0.26, paint);
  for (let y = y0, i = 0; y < y1 - 1; y += 2.5, i++) {
    const t = Math.min(y1, y + 2.5); const a = i % 2 ? -half : half;
    for (const dz of [-half, half]) { beam(k, k.at(x - a, y, dz), k.at(x + a, t, dz), 0.12, paint); beam(k, k.at(x - half, t, dz), k.at(x + half, t, dz), 0.12, paint); }
    for (const dx of [-half, half]) beam(k, k.at(x + dx, y, -a), k.at(x + dx, t, a), 0.12, paint);
  }
}

export interface FinishSite {
  ctx: BuildContext; lf: LocalFrame; P: number; baseL: number; baseR: number; owner: Owner;
  /** The shared checker material (it blazes on finish and lap). */
  checker(cols: number, rows: number): THREE.Material;
}

export function kowloonFinishGantry(s: FinishSite): void {
  const k = kitOf(s.ctx, s.lf);
  const P = s.P + 0.9;
  const H = 13.4;
  for (const side of [-1, 1] as const) {
    const base = side < 0 ? s.baseL : s.baseR;
    pier(k, side * (P + 0.5), base, 3.4, 4.2, 3.6, side < 0 ? '#19e6ff' : '#ff2d95');
    tower(k, side * (P + 0.5), base + 3.9, H + 6.4, 1.05, 'craneYellow');
    box(k, side * (P + 0.5), H + 6.6, 0, 3.0, 0.3, 3.0, 'black');
    const p = k.at(side * (P + 0.5), H + 7.5, 0);
    k.ctx.kit.emissive('#ff2a2a', 3.0, p[0], p[2]).sphereAt(p[0], p[1], p[2], 0.34, 0.34, 0.34, 8, 5);
  }
  // the arched truss from tower to tower: two chords and a zig-zag web, front and back
  const n = Math.max(12, Math.round((P * 2) / 2.6));
  const lower = (x: number): number => H + 1.5 * Math.cos((x / P) * (Math.PI / 2));
  const upper = (x: number): number => H + 2.5 + 1.5 * Math.cos((x / P) * (Math.PI / 2));
  for (const z of [-1.05, 1.05]) {
    for (let i = 0; i < n; i++) {
      const a = -P + (2 * P * i) / n; const b = -P + (2 * P * (i + 1)) / n;
      beam(k, k.at(a, lower(a), z), k.at(b, lower(b), z), 0.3, 'grey');
      beam(k, k.at(a, upper(a), z), k.at(b, upper(b), z), 0.3, 'grey');
      beam(k, k.at(a, i % 2 ? upper(a) : lower(a), z), k.at(b, i % 2 ? lower(b) : upper(b), z), 0.13, 'grey');
    }
  }
  for (let i = 0; i <= n; i += 2) { const x = -P + (2 * P * i) / n; beam(k, k.at(x, lower(x), -1.05), k.at(x, lower(x), 1.05), 0.14, 'grey'); }
  // short tubes under the truss, a wide gap after each
  for (let x = -P + 3; x < P - 2; x += 5.4) {
    const tilt = Math.atan2(lower(x + 0.9) - lower(x - 0.9), 1.8);
    for (const z of [-1.1, 1.1]) glow(k, '#19e6ff', 3.0, x, lower(x) - 0.34, z, 1.8, 0.12, 0.16, tilt);
  }
  // the banner: a framed board standing on the arch, the name board between two checker bands
  const w = Math.min(P * 1.3, 30); const h = 5.6; const y0 = upper(w / 2) + 0.7;
  box(k, 0, y0 + h / 2, 0, w + 0.7, h + 0.5, 0.36, 'black');
  for (const y of [y0 - 0.36, y0 + h + 0.36]) box(k, 0, y, 0, w + 1.2, 0.24, 0.62, 'grey');
  for (let i = 0; i <= 4; i++) { const x = -w / 2 - 0.45 + ((w + 0.9) * i) / 4; box(k, x, y0 + h / 2, 0, 0.22, h + 0.9, 0.62, 'grey'); beam(k, k.at(x, upper(x), 0), k.at(x, y0 - 0.3, 0), 0.24, 'grey'); }
  for (const [j, yy] of [[0, y0 + 0.65], [1, y0 + h - 0.65]] as const) {
    for (const dir of [1, -1] as const) {
      const mat = s.checker(Math.round(w / 0.95), 1);
      const board = new THREE.Mesh(s.owner.geo(new THREE.PlaneGeometry(w, 0.95)), mat);
      board.name = j === 1 && dir === 1 ? 'gantry:board' : 'gantry:board:band';
      s.lf.world(0, yy, dir * 0.2, board.position);
      board.rotation.y = s.lf.yaw + (dir > 0 ? 0 : Math.PI);
      s.owner.obj(board, s.ctx.root);
    }
  }
  const cells = Math.max(5, Math.floor((w - 2) / 2.9));
  for (const dir of [1, -1] as const) {
    const p = k.at(0, y0 + 1.42, dir * 0.21);
    k.draw.panel(L.signs, dir > 0 ? 'neonAmber' : 'neonPink', p[0], p[1], p[2], dir * Math.sin(s.lf.yaw), dir * Math.cos(s.lf.yaw), cells * 2.75, 2.75, dir > 0 ? 2 : 5, dir > 0 ? 1 : 3, 1 / 2.75);
  }
  // hooded floodlights on short arms over the banner, and the sodium flood on each side (as the shared gantry lit it)
  for (const side of [-1, 1] as const) {
    for (const f of [0.22, 0.62]) {
      const x = side * w * 0.5 * f * 1.5;
      beam(k, k.at(x, y0 + h + 0.4, 0), k.at(x, y0 + h + 1.5, 1.1), 0.14, 'grey');
      k.ctx.kit.surface('carbon', s.lf.x, s.lf.z).box(s.lf.xf(x, y0 + h + 1.55, 1.3, 1.3, 0.6, 0.8, 0, -0.5, 0));
      glow(k, '#ffd9a0', 3.4, x, y0 + h + 1.32, 1.7, 1.0, 0.16, 0.16);
    }
    const wp = s.lf.world(side * s.P * 0.55, H + 7.9, 1.6);
    s.ctx.lights.add({ x: wp.x, y: wp.y, z: wp.z, color: '#ffa030', intensity: 1500, distance: 105, spot: { dx: 0, dy: -1, dz: 0, angle: 0.38, penumbra: 0.45 }, volumetric: 0.5 });
  }
  const cp = s.lf.world(0, H - 1, 3);
  s.ctx.lights.add({ x: cp.x, y: cp.y, z: cp.z, color: '#00f0ff', intensity: 460, distance: 44 });
}

/** The steel and concrete of one approach hoop (its thin lit tube is the shared hoop mesh). */
export function kowloonHoopArch(ctx: BuildContext, lf: LocalFrame, rx: number, ry: number): void {
  const k = kitOf(ctx, lf);
  latticeArch(k.draw.at(L.plain, 'grey', lf.x, lf.z), lf, rx + 0.62, ry + 0.62, 0, 0.85, 18, 0.18);
  for (const side of [-1, 1] as const) {
    pier(k, side * (rx + 0.75), 0, 1.7, 2.0, 2.2, side < 0 ? '#19e6ff' : '#ff2d95');
  }
}

/** The start-light structure just ahead of the grid: truss, piers and the five lamp housings (lamps at x = (i - 2) * 3.9, y = Hbar - 0.6). */
export function kowloonStartArch(ctx: BuildContext, lf: LocalFrame, sP: number, Hbar: number, baseL: number, baseR: number): void {
  const k = kitOf(ctx, lf);
  for (const side of [-1, 1] as const) {
    const base = side < 0 ? baseL : baseR;
    pier(k, side * (sP + 0.5), base, 2.8, 3.2, 3.0, side < 0 ? '#19e6ff' : '#ff2d95');
    tower(k, side * (sP + 0.5), base + 3.3, Hbar + 3.4, 0.85, 'craneYellow');
  }
  const n = Math.max(10, Math.round((sP * 2) / 2.8));
  for (const z of [-0.6, 0.6]) {
    for (const y of [Hbar + 1.7, Hbar + 3.2]) beam(k, k.at(-sP, y, z), k.at(sP, y, z), 0.24, 'grey');
    for (let i = 0; i < n; i++) {
      const a = -sP + (2 * sP * i) / n; const b = -sP + (2 * sP * (i + 1)) / n;
      beam(k, k.at(a, i % 2 ? Hbar + 3.2 : Hbar + 1.7, z), k.at(b, i % 2 ? Hbar + 1.7 : Hbar + 3.2, z), 0.11, 'grey');
    }
  }
  const drum = k.draw;
  const y = Hbar - 0.6;
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 3.9;
    // two hangers, a drum body, a yellow bezel standing proud of the lens and a visor over it
    for (const dx of [-0.7, 0.7]) beam(k, k.at(x + dx, y + 1.2, -0.15), k.at(x + dx, Hbar + 1.7, 0), 0.16, 'grey');
    // (a cylinder grows from its base: this one runs from z = -0.75 to 0.50, just BEHIND the lens at 0.55)
    drum.at(L.plain, 'charcoal', lf.x, lf.z).cyl(lf.xf(x, y, -0.75, 1, 1, 1, 0, Math.PI / 2, 0), 1.5, 1.5, 1.25, 14, 'both');
    const ring = new THREE.TorusGeometry(1.31, 0.15, 6, 26);
    drum.at(L.plain, 'craneYellow', lf.x, lf.z).add(ring, lf.xf(x, y, 0.6));
    ring.dispose();
    // the lens seat inside the bezel, its bolts, and the glint of the glass (seen on a lamp that is off)
    const seat = new THREE.TorusGeometry(1.15, 0.055, 5, 26);
    drum.at(L.plain, 'steel', lf.x, lf.z).add(seat, lf.xf(x, y, 0.66));
    seat.dispose();
    for (let b = 0; b < 8; b++) { const t = ((b + 0.5) / 8) * Math.PI * 2; box(k, x + Math.cos(t) * 1.31, y + Math.sin(t) * 1.31, 0.77, 0.13, 0.13, 0.09, 'black'); }
    for (const [t0, t1] of [[2.05, 2.45], [2.55, 2.75]] as const) {
      const z = 0.55 + LENS_BULGE * (1 - (0.82 / LENS_R) ** 2) + 0.03;
      glow(k, '#bcd2ff', 0.42, x + Math.cos((t0 + t1) / 2) * 0.82, y + Math.sin((t0 + t1) / 2) * 0.82, z, (t1 - t0) * 0.82, 0.05, 0.02, (t0 + t1) / 2 - Math.PI / 2);
    }
    // a deep hood over the lamp: curved sheet in segments with side cheeks, a painted lip along its edge
    for (let a = -4; a <= 4; a++) {
      const t = Math.PI / 2 + a * 0.215;
      const roll = t - Math.PI / 2;
      const p = k.at(x + Math.cos(t) * 1.53, y + Math.sin(t) * 1.53, 1.02 - Math.abs(a) * 0.05);
      drum.box(L.plain, 'charcoal', p[0], p[1], p[2], 0.35, 0.1, 1.06 - Math.abs(a) * 0.1, lf.yaw, 0, roll);
      const q = k.at(x + Math.cos(t) * 1.55, y + Math.sin(t) * 1.55, 1.55 - Math.abs(a) * 0.1);
      drum.box(L.plain, 'grey', q[0], q[1], q[2], 0.35, 0.14, 0.07, lf.yaw, 0, roll);
    }
    glow(k, '#19e6ff', 2.4, x, y - 1.72, 0.2, 1.1, 0.09, 0.12);
    // the back of the drum (what is seen once the line is crossed): a rim ring, a cross brace and a small service lamp
    for (let a = 0; a < 8; a++) {
      const t = (a / 8) * Math.PI * 2; const u = ((a + 1) / 8) * Math.PI * 2;
      beam(k, k.at(x + Math.cos(t) * 1.36, y + Math.sin(t) * 1.36, -0.77), k.at(x + Math.cos(u) * 1.36, y + Math.sin(u) * 1.36, -0.77), 0.19, 'steel');
    }
    for (const m of [-1, 1]) beam(k, k.at(x - 0.9, y - 0.9 * m, -0.78), k.at(x + 0.9, y + 0.9 * m, -0.78), 0.15, 'grey');
    glow(k, '#ffb23a', 2.0, x, y, -0.86, 0.34, 0.34, 0.1);
  }
}
