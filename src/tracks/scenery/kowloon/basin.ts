/**
 * THE LEAP LANDING BASIN (main loop s 3745 to 4160): open water with soft banks, made into a harbour. A lit quay kerb with a
 * reflective nosing runs along both edges so the water's end is never in doubt; behind it rip-rap, moored sampans and junks under
 * mat sails, drowned cars and sunken hoardings; floodlight masts laying pools on the water; lit warehouses on the shore; and, on
 * the outside of the bend ahead of the leap, the FERRY PIER with its terminal, clock tower and a double-deck ferry alongside: the
 * landing's target.
 *
 * Everything stands beyond the channel's edge (the kerb 2.2 m out).
 */
import { aimSpot, type SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { leanAt, L, staticDraw, type Draw, type PaintName } from './city/draw';
import { at, car, face, frame, lamp, lampMast, lantern, loft, member, part, plate, railing, sampan, type Glow, type Section } from './city/models';
import { PAL, clearOf, edgeAt, type EdgePoint } from './kit';
import { NEON_PAINTS } from './blocks';

export const BASIN = [3748, 4158] as const;
/** The kerb stands this far beyond the water's edge, m. */
export const KERB_OUT = 2.2;
export const PIER_S = 3978;
/** Where the observation wheel stands (left bank) and the floating restaurant is moored (right bank), see ./waterfront, and the
 *  stretch each keeps to itself, m along the course either way. */
export const WHEEL_S = 3912;
export const PALACE_S = 3884;
/** Where the laden coaster lies at anchor (left bank, past the ferry pier). */
export const COASTER_S = 4074;
const taken = (s: number, side: number): boolean => (side < 0 && (Math.abs(s - WHEEL_S) < 32 || Math.abs(s - COASTER_S) < 30)) || (side > 0 && Math.abs(s - PALACE_S) < 24);

const ep = (): EdgePoint => ({} as EdgePoint);

/** A junk: a lofted wooden hull with a high stern, a deck house, two battened mat sails and lanterns. */
function junk(draw: Draw, glow: Glow, x: number, y: number, z: number, yaw: number, len: number, sail: PaintName): void {
  const m = frame(x, y, z, yaw);
  const h = len / 2; const w = len * 0.17;
  const sec = (zz: number, k: number, top: number): Section => ({ z: zz, pts: [[w * k, top], [w * k * 0.94, 0.7], [w * k * 0.55, -0.5], [0, -0.7], [-w * k * 0.55, -0.5], [-w * k * 0.94, 0.7], [-w * k, top]] });
  const secs = [sec(-h, 0.3, 2.6), sec(-h * 0.65, 0.85, 1.8), sec(0, 1, 1.6), sec(h * 0.55, 0.95, 2.1), sec(h, 0.7, 3.4)];
  loft(draw, m, L.planks, 'timber', secs);
  plate(draw, m, L.planks, 'rust', secs[4]!.pts, h - 0.08, 0.16);
  part(draw, m, L.planks, 'brick', 0, 1.35, 0, w * 1.7, 0.16, len * 0.84);
  part(draw, m, L.shophouse, 'brick', 0, 2.6, h * 0.55, w * 1.35, 2.3, len * 0.2);
  part(draw, m, L.corrugated, 'rust', 0, 3.9, h * 0.55, w * 1.6, 0.22, len * 0.24);
  for (const [zz, tall, wide] of [[-h * 0.38, len * 0.62, len * 0.3], [h * 0.12, len * 0.78, len * 0.4]] as const) {
    member(draw, m, L.planks, 'bamboo', [0, 1.2, zz], [0, tall + 2.2, zz], 0.24);
    // the sail: a fan of matting between its battens, set a little off the course's line
    const n = 5;
    for (let i = 0; i < n; i++) {
      const y0 = 3 + (tall - 1.4) * (i / n); const y1 = 3 + (tall - 1.4) * ((i + 1) / n);
      const w0 = wide * (1 - 0.32 * (i / n)); const w1 = wide * (1 - 0.32 * ((i + 1) / n));
      for (const s of [-1, 1] as const) face(draw, m, L.awning, sail, [s * 0.14, y0, zz - w0 * 0.35], [s * 0.14, y0, zz + w0 * 0.65], [s * 0.3, y1, zz - w1 * 0.35], [s * 0.3, y1, zz + w1 * 0.65], [s, 0, 0], [0, y0, w0, y1]);
      member(draw, m, L.planks, 'bamboo', [0.26, y1, zz - w1 * 0.38], [0.26, y1, zz + w1 * 0.68], 0.14);
    }
    lamp(glow, m, PAL.red, 3.0, 0, tall + 2.4, zz, 0.3, 0.3, 0.3);
  }
  for (const s of [-1, 1]) for (const zz of [-h * 0.5, 0, h * 0.4]) { const p = at(m, s * w * 0.9, 2.25, zz); lantern(glow, draw, p[0], p[1], p[2], '#ff5a2a', 0.32, false); }
  lamp(glow, m, PAL.sodium, 2.4, 0, 2.6, h * 0.65 + 0.06, w * 0.9, 0.5, 0.06);
}

/** A lit shore warehouse or terraced block with a pitched roof and a hoarding. */
function shed(draw: Draw, glow: Glow, r: () => number, x: number, g: number, z: number, yaw: number, nx: number, nz: number): void {
  const w = 12 + r() * 8; const len = 22 + r() * 16; const h = 8 + r() * 12;
  const c = Math.cos(yaw); const s = Math.sin(yaw);
  const layer = r() < 0.5 ? L.shophouse : r() < 0.5 ? L.tenement : L.tower;
  const paint = (['brick', 'concreteWarm', 'olive', 'slate', 'cream'] as const)[Math.floor(r() * 5)]!;
  const faces: Array<readonly [number, number, number, number]> = [[c, -s, w / 2, len], [-c, s, w / 2, len], [s, c, len / 2, w], [-s, -c, len / 2, w]];
  faces.forEach(([fx, fz, off, width], i) => draw.panel(layer, paint, x + fx * off, g - 2, z + fz * off, fx, fz, width, h + 2, i * 7.2 + r() * 9, 0));
  draw.box(L.corrugated, r() < 0.5 ? 'rust' : 'grey', x, g + h + 0.35, z, w + 1, 0.7, len + 1, yaw);
  draw.box(L.corrugated, 'grey', x, g + h + 1.2, z, w * 0.35, 1.1, len * 0.8, yaw);
  let best = faces[0]!; let score = -2;
  for (const f of faces) { const d = f[0] * nx + f[1] * nz; if (d > score) { score = d; best = f; } }
  const [fx, fz, off, width] = best;
  const size = Math.min(2.8, (width - 1) / 3);
  if (r() < 0.65) draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, x + fx * (off + 0.2), g + h - size - 0.6, z + fz * (off + 0.2), fx, fz, size * 3, size, r() * 4, r() * 4, 1 / size);
  leanAt(glow(PAL.sodium, 2.0, x, z), x + fx * (off + 0.14), g + 3.1, z + fz * (off + 0.14), Math.abs(fz) > 0.7 ? width * 0.8 : 0.16, 0.18, Math.abs(fz) > 0.7 ? 0.16 : width * 0.8, Math.atan2(fx, fz) + Math.PI / 2);
}

export const buildKowloonBasin: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => kit.emissive(color, intensity, x, z);
  const clear = clearOf(ctx);
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const sample = createTrackSample();
  const r = ctx.rng('kowloon:basin');

  // ── the kerb: a concrete quay edge with a hazard coping and a reflective nosing, along both banks ──
  for (const side of [-1, 1] as const) {
    const col = side < 0 ? PAL.cyan : PAL.pink;
    let k = 0;
    for (let s = BASIN[0]; s < BASIN[1] - 0.1; s += 8, k++) {
      const a = edgeAt(spline, s, side, KERB_OUT, ep()); const b = edgeAt(spline, s + 8, side, KERB_OUT, ep());
      draw.beam(L.plain, 'concreteWarm', a.x, a.water - 0.45, a.z, b.x, b.water - 0.45, b.z, 1.2, 2.1);
      draw.beam(L.hazard, 'concrete', a.x, a.water + 0.68, a.z, b.x, b.water + 0.68, b.z, 1.24, 0.17);
      const i0 = edgeAt(spline, s + 0.2, side, KERB_OUT - 0.66, ep()); const i1 = edgeAt(spline, s + 7.8, side, KERB_OUT - 0.66, ep());
      const len = Math.hypot(i1.x - i0.x, i1.z - i0.z);
      leanAt(glow(col, 2.1, i0.x, i0.z), (i0.x + i1.x) / 2, (i0.water + i1.water) / 2 + 0.34, (i0.z + i1.z) / 2, 0.08, 0.12, len, Math.atan2(-(i1.x - i0.x), -(i1.z - i0.z)));
      if (k % 2 === 0) draw.box(L.plain, 'black', i0.x, i0.water + 0.05, i0.z, 0.5, 0.8, 1.1, i0.yaw);
      // rip-rap behind the kerb
      for (let i = 0; i < (rich ? 2 : 1); i++) {
        const p = edgeAt(spline, s + r() * 8, side, KERB_OUT + 1 + r() * 2.8, ep());
        const sz = 0.7 + r() * 1.3;
        draw.box(L.plain, r() < 0.5 ? 'wet' : 'concrete', p.x, p.water - 0.15 + r() * 0.5, p.z, sz * 1.3, sz * 0.7, sz, r() * 3, r() - 0.5, r() - 0.5);
      }
    }
  }

  // ── moorings: sampans and junks, drowned cars and hoardings ──
  const m = ctx.rng('kowloon:moorings');
  for (const side of [-1, 1] as const) {
    for (let s = BASIN[0] + 14, k = 0; s < BASIN[1] - 20; s += 17 + m() * 9, k++) {
      // (on the left bank the course's banked water reaches only ten metres past the kerb: boats stay on it)
      const out = m() * 9;
      const p = edgeAt(spline, s, side, side < 0 ? 5 + out * 0.36 : 7 + out, ep());
      if ((s > PIER_S - 34 && s < PIER_S + 62 && side < 0) || taken(s, side)) continue;
      if (clear.blocked(p.x, p.water + 1, p.z, 4, s)) continue;
      const roll = m();
      const g = ctx.ground.heightAt(p.x, p.z);
      const y = Math.max(p.water, g > -900 ? g - 0.2 : p.water);
      if (roll < 0.38) {
        sampan(draw, glow, frame(p.x, y - 0.05, p.z, p.yaw + (m() - 0.5) * 0.9), 6.5 + m() * 3, m() < 0.5 ? 'timber' : 'rust', k);
        if (rich && m() < 0.6) { const q = edgeAt(spline, s + 3, side, 5.4, ep()); sampan(draw, glow, frame(q.x, q.water - 0.05, q.z, q.yaw + (m() - 0.5) * 0.4), 5 + m() * 2, 'bamboo', k + 3); }
      } else if (roll < 0.58 && !(side < 0 && s < 3790)) { // (no tall sails across the freighter's bow)
        junk(draw, glow, p.x, y - 0.1, p.z, p.yaw + (m() - 0.5) * 0.5, 13 + m() * 5, m() < 0.5 ? 'red' : 'orange');
      } else if (roll < 0.76) {
        car(draw, glow, frame(p.x, y - 0.75 - m() * 0.4, p.z, m() * 6.28, (m() - 0.5) * 0.5, (m() - 0.5) * 0.6), m() < 0.5 ? 'yellow' : 'white', m() < 0.4);
      } else if (roll < 0.9) {
        // a hoarding standing out of the flood, tilted, still lit
        const tilt = (m() - 0.5) * 0.34;
        const b = frame(p.x, y - 0.8, p.z, p.yaw - side * (Math.PI / 2) + (m() - 0.5) * 0.7, 0, tilt);
        part(draw, b, L.plain, 'black', 0, 3.4, 0, 7.4, 3.8, 0.3);
        face(draw, b, L.signs, NEON_PAINTS[Math.floor(m() * NEON_PAINTS.length)]!, [-3.5, 1.7, 0.18], [3.5, 1.7, 0.18], [-3.5, 5.1, 0.18], [3.5, 5.1, 0.18], [0, 0, 1], [k % 4, (k * 3) % 4, (k % 4) + 4, ((k * 3) % 4) + 2]);
        for (const x of [-3, 3]) member(draw, b, L.plain, 'steel', [x, -1, 0], [x, 1.6, 0], 0.3);
      }
    }
    // floodlight masts behind the kerb, their pools laid on the water
    for (let s = BASIN[0] + (side < 0 ? 10 : 33), k = 0; s < BASIN[1]; s += 46, k++) {
      if (Math.abs(s - PIER_S) < 30 && side < 0) continue;
      const p = edgeAt(spline, s, side, KERB_OUT + 1.6, ep());
      const nx = -side * Math.cos(p.yaw); const nz = side * Math.sin(p.yaw);
      draw.box(L.plain, 'concrete', p.x, p.water + 0.6, p.z, 1.7, 1.4, 1.7, p.yaw);
      lampMast(glow, draw, p.x, p.water + 1, p.z, 13.5, nx, nz, side < 0 ? '#bfe8ff' : '#ffd8ea', 1.6);
      leanAt(glow(PAL.ice, 4.2, p.x, p.z), p.x + nx * 0.2, p.water + 13.2, p.z + nz * 0.2, 0.4, 0.55, 1.5, p.yaw);
      const hit = edgeAt(spline, s + 8, side, -p.hw * 0.45, ep());
      const lx = p.x + nx * 2; const lz = p.z + nz * 2; const ly = p.water + 14.2;
      ctx.lights.add({ x: lx, y: ly, z: lz, color: side < 0 ? '#cdeaff' : '#ffdcec', intensity: 4800, distance: 90, spot: aimSpot(lx, ly, lz, hit.x, hit.water, hit.z, 0.8, 0.6), volumetric: 0.4 });
    }
  }

  // ── the shore: lit warehouses and terraces ──
  const w = ctx.rng('kowloon:shore');
  for (let s = BASIN[0] + 10; s < BASIN[1]; s += ctx.q.quality === 'low' ? 44 : 27) {
    for (const side of [-1, 1] as const) {
      for (const [out0, spread] of [[34, 14], [66, 24]] as const) {
        spline.sampleAt(0, s + (w() - 0.5) * 12, 0, sample);
        const u = side * (sample.halfWidth + out0 + w() * spread);
        const x = sample.cx + sample.rx * u; const z = sample.cz + sample.rz * u;
        const g = ctx.ground.heightAt(x, z);
        if (g < -900 || g > 30 || (Math.abs(s - PIER_S) < 34 && side < 0 && out0 < 40) || (taken(s, side) && out0 < 40)) continue;
        if (clear.blocked(x, g + 4, z, 14) || w() < 0.18) continue;
        shed(draw, glow, w, x, Math.max(g, sample.cy - 0.5), z, Math.atan2(-sample.tx, -sample.tz) + (w() - 0.5) * 0.4, -side * sample.rx, -side * sample.rz);
      }
    }
  }

  // ── the ferry pier on the outside of the bend: deck on piles, terminal, clock tower, ferry alongside ──
  {
    const e = edgeAt(spline, PIER_S, -1, KERB_OUT, ep());
    // the pier's frame: local +X runs along the course, local +Z toward the water
    const m = frame(e.x, e.water, e.z, e.yaw + Math.PI / 2);
    part(draw, m, L.planks, 'timber', 0, 0.85, -13, 46, 0.5, 25);
    for (let x = -21; x <= 21; x += 6) for (const z of [-1.4, -12, -24]) member(draw, m, L.planks, 'rust', [x, -3, z], [x, 0.7, z], 0.6);
    railing(draw, [-23, -15.4, -7.8, 7.8, 15.4, 23].map((x) => at(m, x, 1.1, -0.8)), 1.1, 'yellow', 0.12);
    // the terminal: a long glazed hall under a swept roof
    part(draw, m, L.plain, 'concreteWarm', 0, 5.6, -19, 34, 9, 10);
    face(draw, m, L.shopfront, 'cream', [-17, 1.1, -13.9], [17, 1.1, -13.9], [-17, 5.7, -13.9], [17, 5.7, -13.9], [0, 0, 1], [0, 0, 32, 4]);
    face(draw, m, L.curtain, 'steel', [-17, 5.9, -13.9], [17, 5.9, -13.9], [-17, 10, -13.9], [17, 10, -13.9], [0, 0, 1], [0, 0, 34, 4]);
    for (const s of [-1, 1] as const) face(draw, m, L.shophouse, 'rose', [s * 17.05, 1.1, -19 + s * 5], [s * 17.05, 1.1, -19 - s * 5], [s * 17.05, 10, -19 + s * 5], [s * 17.05, 10, -19 - s * 5], [s, 0, 0], [0, 0, 10, 8.9]);
    part(draw, m, L.corrugated, 'green', 0, 11.2, -16.4, 37, 0.6, 9.4, 0, 0.26);
    part(draw, m, L.corrugated, 'green', 0, 11.2, -21.8, 37, 0.6, 6, 0, -0.34);
    lamp(glow, m, PAL.amber, 2.6, 0, 10.2, -11.9, 36, 0.14, 0.14);
    part(draw, m, L.plain, 'black', 0, 13.6, -13.8, 18.4, 3.4, 0.3);
    face(draw, m, L.signs, 'neonAmber', [-8.7, 12.2, -13.6], [8.7, 12.2, -13.6], [-8.7, 15.1, -13.6], [8.7, 15.1, -13.6], [0, 0, 1], [1, 2, 7, 3]);
    // the clock tower
    part(draw, m, L.shophouse, 'brick', 19.5, 12, -18, 6, 22, 6);
    for (const [fx, fz] of [[0, 3.05], [-3.05, 0], [3.05, 0]] as const) {
      const p = at(m, 19.5 + fx, 19.6, -18 + fz); const q = at(m, 19.5 + fx * 1.04, 19.6, -18 + fz * 1.04);
      glow(PAL.ice, 1.9, p[0], p[2]).sphereAt(p[0], p[1], p[2], fx ? 0.2 : 1.8, 1.8, fx ? 1.8 : 0.2, 14, 8);
      draw.beam(L.plain, 'black', q[0], q[1], q[2], q[0], q[1] + 1.3, q[2], 0.18);
    }
    part(draw, m, L.corrugated, 'green', 19.5, 23.6, -18, 7.4, 0.8, 7.4);
    part(draw, m, L.corrugated, 'green', 19.5, 25.2, -18, 4.4, 2.4, 4.4, 0.785);
    member(draw, m, L.plain, 'yellow', [19.5, 26, -18], [19.5, 31, -18], 0.3);
    lamp(glow, m, PAL.red, 3.6, 19.5, 31.4, -18, 0.6, 0.6, 0.6);
    for (let x = -20; x <= 14; x += 5.6) { const p = at(m, x, 4.7, -11.6); lantern(glow, draw, p[0], p[1], p[2], '#ff5a2a', 0.45, rich); member(draw, m, L.plain, 'black', [x, 4.9, -11.6], [x, 6, -13.8], 0.08); }
    // the ferry: a double-deck boat moored along the pier head
    const f = frame(...at(m, 42, 0, -3.4), e.yaw);
    const hull: Array<readonly [number, number]> = [[3.0, 1.9], [2.7, 0.3], [1.5, -0.8], [-1.5, -0.8], [-2.7, 0.3], [-3.0, 1.9]];
    const sc = (zz: number, k: number): Section => ({ z: zz, pts: hull.map((p) => [p[0] * k, p[1]] as const) });
    const secs = [sc(-15, 0.14), sc(-11.5, 0.85), sc(-6, 1), sc(8, 1), sc(13, 0.8), sc(15, 0.4)];
    loft(draw, f, L.hull, 'shipNavy', secs);
    part(draw, f, L.deck, 'asphalt', 0, 1.9, 0, 5.7, 0.14, 24);
    for (const [y0, wid, len] of [[2.0, 5.5, 22], [3.9, 4.8, 17]] as const) {
      part(draw, f, L.plain, 'shipWhite', 0, y0 + 0.2, 0, wid, 0.4, len);
      for (const s of [-1, 1] as const) face(draw, f, L.carWindows, 'cream', [s * wid / 2, y0 + 0.4, s * len / 2], [s * wid / 2, y0 + 0.4, -s * len / 2], [s * wid / 2, y0 + 1.7, s * len / 2], [s * wid / 2, y0 + 1.7, -s * len / 2], [s, 0, 0], [0, 0.55, len, 1.7]);
      part(draw, f, L.plain, 'shipWhite', 0, y0 + 1.8, 0, wid + 0.3, 0.2, len + 1.2);
    }
    part(draw, f, L.plain, 'shipRed', 0, 6.6, 2.5, 1.8, 1.8, 2.4);
    lamp(glow, f, PAL.green, 3.6, 2.4, 5.9, -7, 0.3, 0.3, 0.3); lamp(glow, f, PAL.ice, 3.8, 0, 8.4, -3, 0.34, 0.34, 0.34);
    member(draw, f, L.plain, 'shipWhite', [0, 5.8, -3], [0, 8.2, -3], 0.16);
    for (const s of [-1, 1]) lamp(glow, f, PAL.amber, 2.0, s * 3.02, 1.8, 0, 0.06, 0.1, 22);
    const lp = at(m, -8, 14, -3);
    const hit = at(m, 0, 0, 12);
    ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: '#ffdca8', intensity: 3400, distance: 80, spot: aimSpot(lp[0], lp[1], lp[2], hit[0], hit[1], hit[2], 0.85, 0.6), volumetric: 0.5 });
    ctx.lights.add({ x: at(m, 8, 9, -8)[0], y: at(m, 8, 9, -8)[1], z: at(m, 8, 9, -8)[2], color: '#ffcf94', intensity: 1500, distance: 55 });
  }
};
