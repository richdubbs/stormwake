/**
 * ROUTE 2, THE RAIN-CURTAIN CULVERT (secret id 'rain-culvert', hiding 'curtain', entry 'level'): a storm drain in the left wall of
 * the flooded station hall (main s 1356-1715). A veil of falling water (the curtain item at the mouth) hangs over the opening, and
 * behind it a service culvert runs 366 m under the hall with two big penstock pipes along its walls, a gold core and a jet of
 * water that pushes a boat on.
 *
 * THE CLUE (named `kowloon-clue-raincurtain:*`, readable from the hall's right bank 60 m and more away): a great DRAIN MOUTH built
 * on the hall's wall around the opening: concrete jambs with hazard paint, a lintel with a row of lit grate slots, a lit cyan ring
 * arching over the whole mouth, and a fat pipe above it pouring water down both jambs. Every other bay of the hall is a tiled
 * station wall; this one is a lit drain with water coming out of it, which is odd enough to look at and says what it is.
 *
 * THE CULVERT ITSELF: roofed with ceiling slabs on heavy arch ribs, round penstock pipes with flanges along both walls with a lit
 * amber valve every 18 m (the registered `valves` pattern), brick walls with side inflows and grates, warm lamps on the ribs, and
 * the route's rails and lamp standards (rails.ts).
 */
import * as THREE from 'three/webgpu';
import type { SceneryModule, TrackFrame } from '../../kit/types';
import { leanAt, L, staticDraw, type PaintName } from '../city/draw';
import { pourMaterial } from '../looks/curtains';
import { FLOOR, PAL } from './patterns';
import { PropBuilder, edgeFrame, findRoute, frameAt, mainIndexOf, openingOnWall, wallAt, wallNormal, bar } from './kit';
import { routeFaces } from './walls';

export const ARCH_HEIGHT_M = 10.4;
export const GRATE_SLOTS = 7;
export const PIPE_HEIGHT_M = 3.2;
export const VALVE_SPACING_M = 18;
/** Height of the culvert's ceiling over its water, m. */
export const CEILING_M = 10.6;

export const buildCulvert: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'rain-culvert');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const draw = staticDraw(ctx);
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const veil = ctx.layout.curtains.find((c) => c.branch === r.branch);
  const veilS = veil ? veil.s : 14;
  const door = ctx.layout.branches[r.branch]!.doorway;

  // ───────────── THE CLUE: the drain mouth on the hall's wall ─────────────
  {
    const clue = new PropBuilder(ctx, 'kowloon-clue-raincurtain');
    const side = door?.side ?? -1;
    const op = door ? openingOnWall(ctx, r.branch, side, door.s0, door.s1) ?? { s0: door.s0 + 14, s1: door.s0 + 38 } : { s0: 1546, s1: 1570 };
    const s0 = op.s0 - 2.5; const s1 = op.s1 + 2.5; const mid = (s0 + s1) / 2;
    const body = clue.textured('jambs');
    const strip = clue.lit('strip', PAL.cyan, FLOOR.lampIntensity);
    const grate = clue.lit('grate', PAL.ice, 1.7);
    for (const s of [s0, s1]) {
      const w = frameAt(ctx, 0, s, side * (frameAt(ctx, 0, s).halfWidth - 0.45), 0);
      body.box(L.plain, 'concreteWarm', w.x, w.y + 6.4, w.z, 1.2, 13.8, 3.2, w.yaw);
      body.box(L.hazard, 'concrete', w.x - side * w.rx * 0.02, w.y + 1.6, w.z - side * w.rz * 0.02, 1.24, 3.0, 3.26, w.yaw);
      strip.boxAt(w.x - side * w.rx * 0.64, w.y + 6.6, w.z - side * w.rz * 0.64, 0.12, 11.4, 0.34, w.yaw);
    }
    const P = (s: number, out: number, dy: number): [number, number, number] => { const f = frameAt(ctx, 0, s, side * (frameAt(ctx, 0, s).halfWidth + out), dy); return [f.x, f.y, f.z]; };
    // the lintel over the whole mouth, with its row of caged bulkhead lamps on one conduit
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = s0 + ((s1 - s0) * i) / n; const b = s0 + ((s1 - s0) * (i + 1)) / n;
      const p = P(a, -0.5, 13.4); const q = P(b, -0.5, 13.4);
      body.beam(L.plain, 'concrete', p[0], p[1], p[2], q[0], q[1], q[2], 1.2, 2.2);
    }
    const lampS = (i: number): number => s0 + 2.4 + (i / (GRATE_SLOTS - 1)) * (s1 - s0 - 4.8);
    for (let i = 0; i < GRATE_SLOTS; i++) {
      const s = lampS(i);
      const hw = frameAt(ctx, 0, s).halfWidth;
      /** A point of one lamp: `out` metres in front of the lintel's face, `dy` over the water, `along` down the track. */
      const at = (out: number, dy: number, along = 0): TrackFrame => frameAt(ctx, 0, s + along, side * (hw - 1.1 - out), dy);
      const box = (paint: PaintName, out: number, dy: number, w: number, h: number, d: number, along = 0): void => { const p = at(out, dy, along); body.box(L.plain, paint, p.x, p.y, p.z, w, h, d, p.yaw); };
      // the back casting, the dark hood tipped out over the glass, and the cage across it
      box('black', 0.02, 13.28, 0.1, 0.84, 0.92);
      const glass = at(0.12, 13.2);
      grate.boxAt(glass.x, glass.y, glass.z, 0.14, 0.34, 0.5, glass.yaw);
      box('steel', 0.24, 13.5, 0.46, 0.12, 0.82);
      for (const along of [-0.17, 0.17]) box('black', 0.22, 13.2, 0.05, 0.46, 0.055, along);
      box('black', 0.22, 12.99, 0.07, 0.06, 0.66);
      box('steel', 0.04, 13.84, 0.1, 0.44, 0.1);
    }
    for (let i = 0; i < GRATE_SLOTS - 1; i++) {
      const a = P(lampS(i), -1.14, 14.02); const b = P(lampS(i + 1), -1.14, 14.02);
      body.beam(L.plain, 'steel', a[0], a[1], a[2], b[0], b[1], b[2], 0.13, 0.13);
    }
    // the great lit ring arching over the mouth
    const ring = 18;
    for (let i = 0; i < ring; i++) {
      const A = (k: number): [number, number, number] => { const a = (k / ring) * Math.PI; return P(mid - Math.cos(a) * ((s1 - s0) / 2 + 1.4), -0.95, 14.2 + Math.sin(a) * 5.4); };
      const p = A(i); const q = A(i + 1);
      bar(strip, p[0], p[1], p[2], q[0], q[1], q[2], 0.4, 0.4);
    }
    // the pipe that feeds it, with its collars and a red valve wheel
    const p0 = P(s0 - 1, -0.7, 16.2); const p1 = P(s1 + 1, -0.7, 16.2);
    body.beam(L.corrugated, 'rust', p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 1.4, 1.4);
    for (const s of [s0 + 1, mid, s1 - 1]) { const f = frameAt(ctx, 0, s, side * (frameAt(ctx, 0, s).halfWidth - 0.7), 16.2); body.box(L.plain, 'steel', f.x, f.y, f.z, 1.7, 1.7, 0.4, f.yaw); }
    clue.commit({ cullDist: 460, pad: 3 });
    // the water it pours down both jambs (see-through, clear of the opening's middle)
    const pos: number[] = []; const uvs: number[] = []; const info: number[] = []; const idx: number[] = [];
    [s0 + 2.1, s0 + 3.6, s1 - 3.8, s1 - 2.2].forEach((s, k) => {
      const base = pos.length / 3; const w = 0.7 + (k % 2) * 0.5;
      for (let row = 0; row <= 6; row++) {
        const fy = row / 6;
        const f = frameAt(ctx, 0, s, side * (frameAt(ctx, 0, s).halfWidth - 1.25 - (1 - fy) * (1 - fy) * 0.5), 0);
        const hl = Math.hypot(f.tx, f.tz) || 1;
        for (const e of [-0.5, 0.5]) { pos.push(f.x + (f.tx / hl) * e * w * (1.4 - 0.5 * fy), f.y + fy * 12.2 - 0.1, f.z + (f.tz / hl) * e * w * (1.4 - 0.5 * fy)); uvs.push(e + 0.5, fy); info.push(w, 12.2, 0.7, k * 5.3 + 2); }
      }
      for (let row = 0; row < 6; row++) { const b = base + row * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aPour', new THREE.Float32BufferAttribute(info, 4));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const material = pourMaterial(ctx);
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'kowloon:drainpour';
    ctx.root.add(mesh);
    ctx.addDynamic({ update() { /* the shared clock runs the water */ }, dispose() { mesh.removeFromParent(); geo.dispose(); material.dispose(); } });
    // out over the hall's water: nearer the wall it burns through into the culvert behind it
    const lamp = frameAt(ctx, 0, mid, side * (frameAt(ctx, 0, mid).halfWidth - 10), 11);
    ctx.lights.add({ x: lamp.x, y: lamp.y, z: lamp.z, color: '#9fe3ff', intensity: 420, distance: 44 });
    const inner = frameAt(ctx, r.branch, veilS + 8, 0, 6);
    ctx.lights.add({ x: inner.x, y: inner.y, z: inner.z, color: '#9fe3ff', intensity: 480, distance: 40 });
  }

  // ───────────── THE CULVERT: brick walls, a ceiling on arch ribs, round penstocks ─────────────
  const from = veilS + 6; const to = r.length - 22;
  for (const side of [-1, 1] as const) {
    routeFaces(ctx, r.branch, side, from, to, [
      { y0: -1.2, y1: 4.2, out: -0.14, layer: L.stationTile, paints: ['teal', 'olive'] },
      { y0: 4.2, y1: CEILING_M, out: -0.1, layer: L.tenementB, paints: ['brick', 'concreteWarm', 'olive'] },
    ], { salt: 'kowloon:secret:culvert', step: 7, bay: 21 });
    // the mouth, before the veil: the same tiled dado under brick, with the first runs of penstock already on it
    routeFaces(ctx, r.branch, side, 3, from, [
      { y0: -1.2, y1: 4.2, out: -0.14, layer: L.stationTile, paints: ['teal'] },
      { y0: 4.2, y1: CEILING_M, out: -0.1, layer: L.tenementB, paints: ['brick', 'olive'] },
    ], { salt: 'kowloon:secret:culvertmouth', step: 5.5, bay: 11, clearance: 0.2 });
  }
  const STEP = 9;
  let k = 0;
  for (let s = from; s < to - 1; s += STEP, k++) {
    const b = Math.min(to, s + STEP);
    const open = [s, (s + b) / 2, b].some((q) => { const f = frameAt(ctx, r.branch, q); return main.inside(f.x, f.y, f.z, f.halfWidth + 2, 60); });
    if (open) continue;
    // an arch rib: haunches and a crown beam, with a lamp under it
    const pts = [[-1, 0.04, 6.4], [-0.86, 0, 8.9], [-0.5, 0, 10.2], [0, 0, 10.6], [0.5, 0, 10.2], [0.86, 0, 8.9], [1, 0.04, 6.4]] as const;
    const rib = (q: number): Array<[number, number, number]> => pts.map(([u, out, y]) => { const f = frameAt(ctx, r.branch, q, u * (frameAt(ctx, r.branch, q).halfWidth + out), y); return [f.x, f.y, f.z]; });
    const A = rib(s); const B = rib(b);
    for (let i = 0; i < pts.length - 1; i++) {
      const p = A[i]!; const q = A[i + 1]!;
      draw.beam(L.plain, 'concreteWarm', p[0], p[1], p[2], q[0], q[1], q[2], 0.75, 0.55);
      // the lining of the vault between this rib and the next
      const c = B[i]!; const d = B[i + 1]!;
      const m = frameAt(ctx, r.branch, (s + b) / 2, 0, 2);
      draw.quad(L.plain, i === 2 || i === 3 ? 'wet' : 'concrete', A[i]!, c, A[i + 1]!, d, [m.x - p[0], m.y - p[1], m.z - p[2]], [s, i * 2.4, b, (i + 1) * 2.4]);
    }
    const lamp = A[k % 2 ? 2 : 4]!;
    leanAt(kit.emissive(PAL.sodium, FLOOR.lampIntensity, lamp[0], lamp[2]), lamp[0], lamp[1] - 0.45, lamp[2], 0.55, 0.2, 0.55);
    const crown = A[3]!; const next = B[3]!;
    leanAt(kit.emissive(PAL.cyan, FLOOR.railIntensity, crown[0], crown[2]), (crown[0] + next[0]) / 2, (crown[1] + next[1]) / 2 - 0.12, (crown[2] + next[2]) / 2, 0.16, 0.08, STEP * 0.55, frameAt(ctx, r.branch, s).yaw);
  }
  // round penstocks with flanges along both walls, a lit valve every 18 m
  for (const side of [-1, 1] as const) {
    for (let s0 = 6; s0 < r.length - 24; s0 += 8) {
      if (Math.abs(s0 + 4 - veilS) < 7) continue;
      const s1 = Math.min(r.length - 24, s0 + 8);
      const a = edgeFrame(ctx, r.branch, s0, side, -0.42, PIPE_HEIGHT_M);
      const b = edgeFrame(ctx, r.branch, s1, side, -0.42, PIPE_HEIGHT_M);
      if (main.inside((a.x + b.x) / 2, a.y, (a.z + b.z) / 2, 1.5)) continue;
      const va = new THREE.Vector3(a.x, a.y, a.z); const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z); const len = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      const one = new THREE.Vector3(1, 1, 1);
      const g = draw.at(L.corrugated, 'rust', a.x, a.z);
      g.cyl(new THREE.Matrix4().compose(va, q, one), 0.68, 0.68, len + 0.1, rich ? 8 : 6, 'none');
      draw.at(L.plain, 'steel', a.x, a.z).cyl(new THREE.Matrix4().compose(va, q, one), 0.84, 0.84, 0.3, rich ? 8 : 6, 'both');
      draw.box(L.plain, 'black', a.x, a.y - 1.1, a.z, 0.7, 0.8, 0.36, a.yaw);
    }
    let n = 0;
    for (let s = veilS + 12 + VALVE_SPACING_M / 2; s < r.length - 24; s += VALVE_SPACING_M, n++) {
      const f = edgeFrame(ctx, r.branch, s, side, -1.2, PIPE_HEIGHT_M);
      if (main.inside(f.x, f.y, f.z, 1.5)) continue;
      leanAt(kit.emissive(PAL.amber, FLOOR.lampIntensity, f.x, f.z), f.x, f.y, f.z, 0.2, 0.5, 0.5, f.yaw);
      // a side inflow: a grated mouth high in the wall with a lit throat
      if (n % 3 === 1) {
        const w = wallAt(ctx, r.branch, s + 7, side, -0.05, 5.4);
        const [nx, nz] = wallNormal(ctx, r.branch, s + 7, side);
        draw.panel(L.plain, 'black', w[0], w[1], w[2], nx, nz, 2.6, 2.2);
        for (let i = -2; i <= 2; i++) draw.box(L.plain, 'steel', w[0] + nx * 0.12 - nz * i * 0.5, w[1] + 1.1, w[2] + nz * 0.12 + nx * i * 0.5, 0.12, 2.2, 0.12);
        leanAt(kit.emissive(PAL.cyan, FLOOR.railIntensity, w[0], w[2]), w[0] + nx * 0.06, w[1] + 0.12, w[2] + nz * 0.06, Math.abs(nz) * 2.2 + 0.1, 0.14, Math.abs(nx) * 2.2 + 0.1);
      }
    }
  }
};
