/**
 * The Metro Torrent, the FLOODED METRO CONCOURSE and the Escalator Rise (main loop s 1043 to 1914).
 *
 * The hall (s 1356-1715, 54 m wide, a vault 24 m high) is a lit station: neon ribs under the vault, fluorescent tubes (some of them
 * dead), a platform lip with its safety line along the left wall, square pillars with tile bands on both walls, station blades, the
 * derailed train lying along the right wall (eight cars, rolled and half sunk, windows still lit), and an escalator running down
 * into the flood. Everything against a wall is relief of at most 1.2 m: the hall's walls are the generic tunnel shell, which starts
 * exactly at the channel edge.
 *
 * The torrent and the rise carry arch frames over the water (metro entrances) at 9 m or more above it.
 */
import type { SceneryModule } from '../kit/types';
import { KOW_RATES } from './patterns';
import { PAL, TAU, box, dressable, edgeAt, hash01, panel, pointAt, quad, spanBeam, type EdgePoint } from './kit';

export const HALL = { s0: 1356, s1: 1715 } as const;
/** The train's cars lie along the right wall between these distances (the layout puts the derailed train on the right). */
export const TRAIN = { s0: 1368, s1: 1532, cars: 8 } as const;

export const buildKowloonConcourse: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const e = {} as EdgePoint;

  // ── station ribs under the vault, and fluorescent tubes (a few dead) ──
  const hall = ctx.terrain.tunnels.find((t) => t.def.branch === 0 && t.def.s0 <= HALL.s0 + 6 && t.def.s1 >= HALL.s1 - 6);
  const out = new Float32Array(3 * 15);
  if (hall) {
    for (let s = HALL.s0 + 14, k = 0; s < HALL.s1 - 10; s += 22, k++) {
      hall.outline(s, 14, out);
      const t = edgeAt(spline, s, -1, 0, e);
      const tx = -Math.sin(t.yaw) * 0.22; const tz = -Math.cos(t.yaw) * 0.22;
      let cx = 0; let cy = 0; let cz = 0;
      for (let i = 0; i <= 14; i++) { cx += out[i * 3]!; cy += out[i * 3 + 1]!; cz += out[i * 3 + 2]!; }
      cx /= 15; cy /= 15; cz /= 15;
      const col = k % 2 === 0 ? PAL.cyan : PAL.pink;
      const b = kit.emissive(col, 2.6, cx, cz);
      for (let i = 0; i < 14; i++) {
        const a0 = [out[i * 3]!, out[i * 3 + 1]!, out[i * 3 + 2]!] as const;
        const a1 = [out[i * 3 + 3]!, out[i * 3 + 4]!, out[i * 3 + 5]!] as const;
        // inset 0.35 m toward the centre of the section so the rib sits proud of the shell, facing inward
        const mx = (a0[0] + a1[0]) / 2; const my = (a0[1] + a1[1]) / 2; const mz = (a0[2] + a1[2]) / 2;
        const ix = cx - mx; const iy = cy - my; const iz = cz - mz;
        const il = Math.hypot(ix, iy, iz) || 1;
        const o = 0.35 / il;
        const p0 = [a0[0] + ix * o, a0[1] + iy * o, a0[2] + iz * o] as const;
        const p1 = [a1[0] + ix * o, a1[1] + iy * o, a1[2] + iz * o] as const;
        quad(b, [p0[0] - tx, p0[1], p0[2] - tz], [p0[0] + tx, p0[1], p0[2] + tz], [p1[0] - tx, p1[1], p1[2] - tz], [p1[0] + tx, p1[1], p1[2] + tz], [ix, iy, iz]);
      }
    }
    // tubes along two lines under the roof, a quarter of them dead
    for (const u of [-13, 13]) {
      for (let s = HALL.s0 + 10; s < HALL.s1 - 6; s += 6) {
        if (hash01(s * 0.31 + u) < 0.25) continue;
        const roof = hall.roofHeightAt(s, u);
        const p = pointAt(spline, s, u, Math.min(roof - 0.9, 21));
        const q = edgeAt(spline, s, -1, 0, e);
        box(kit.emissive(PAL.ice, 2.4, p.x, p.z), p.x, p.y, p.z, 0.3, 0.12, 3.2, q.yaw);
      }
    }
  }

  // ── pillars with tile bands, and station blades, along both walls ──
  for (const side of [-1, 1] as const) {
    for (let s = HALL.s0 + 18; s < HALL.s1 - 10; s += 14) {
      edgeAt(spline, s, side, -0.55, e);
      if (!dressable(ctx, s, side, true)) continue;
      const h = 21;
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      box(kit.surface('concrete', e.x, e.z), e.x, e.water + h / 2, e.z, 1.0, h, 1.5, e.yaw);
      const tileCol = side < 0 ? PAL.cyan : PAL.pink;
      panel(kit.emissive(tileCol, 1.3, e.x, e.z), e.x + fx * 0.52, e.water + 4.2, e.z + fz * 0.52, tx, tz, 1.1, 5.5, fx, fz);
      panel(kit.emissive(PAL.ice, 2.4, e.x, e.z), e.x + fx * 0.52, e.water + 11.5, e.z + fz * 0.52, tx, tz, 1.1, 0.35, fx, fz);
    }
    // blades: station signs hung out from the wall over the water, one every 56 m
    for (let s = HALL.s0 + 40; s < HALL.s1 - 20; s += 56) {
      edgeAt(spline, s, side, -0.4, e);
      if (!dressable(ctx, s, side, true)) continue;
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const cx = e.x + fx * 1.8; const cz = e.z + fz * 1.8;
      box(kit.emissive(PAL.ice, 2.6, cx, cz), cx, e.water + 13, cz, 3.2, 1.8, 0.14, e.yaw);
      box(kit.emissive(side < 0 ? PAL.cyan : PAL.pink, 3.0, cx, cz), cx, e.water + 13, cz, 2.6, 0.5, 0.2, e.yaw);
    }
  }

  // ── the platform lip along the left wall (opposite the train) with its safety line ──
  for (let s = HALL.s0 + 30; s < HALL.s1 - 14; s += 12) {
    edgeAt(spline, s, -1, -0.5, e);
    if (!dressable(ctx, s, -1, true)) continue;
    const t = e.water + 1.5;
    box(kit.surface('concrete', e.x, e.z, false), e.x, t - 0.35, e.z, 1.0, 0.7, 12.3, e.yaw);
    const fx = Math.cos(e.yaw); const fz = -Math.sin(e.yaw);
    kit.emissive(PAL.amber, 2.6, e.x, e.z).boxAt(e.x + fx * 0.28, t + 0.02, e.z + fz * 0.28, 0.14, 0.05, 12.3, e.yaw);
  }

  // ── the derailed train along the right wall ──
  const carLen = (TRAIN.s1 - TRAIN.s0) / TRAIN.cars;
  const trainRng = ctx.rng('kowloon:train');
  for (let c = 0; c < TRAIN.cars; c++) {
    const s = TRAIN.s0 + (c + 0.5) * carLen;
    edgeAt(spline, s, 1, -0.6, e);
    if (!dressable(ctx, s, 1, true)) continue;
    const roll = (trainRng() - 0.5) * 0.5 * (c < 3 ? 1.6 : 0.8);
    const yaw = e.yaw + (trainRng() - 0.5) * 0.1;
    const sink = 0.4 + trainRng() * 1.4 + (c === 0 ? 0.9 : 0);
    const cy = e.water - sink + 2.0;
    const fx = -Math.cos(e.yaw); const fz = Math.sin(e.yaw); // toward the channel from the right wall
    const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
    const cx = e.x + fx * 0.1; const cz = e.z + fz * 0.1;
    box(kit.surface('paintedSteel', cx, cz), cx, cy, cz, 1.1, 3.8, carLen - 1.4, yaw, 0, roll);
    box(kit.surface('concrete', cx, cz, false), cx, cy + 2.15, cz, 0.8, 0.5, carLen - 1.8, yaw, 0, roll);
    // lit windows: the interior lights stayed on; amber, with a cyan car among them
    const wy = cy + 0.7 + Math.max(0, -roll) * 0.4;
    if (wy > e.water - 0.2) panel(kit.emissive(c === 3 ? PAL.cyan : PAL.sodium, 1.7, cx, cz), cx + fx * 0.62, wy, cz + fz * 0.62, tx, tz, carLen - 3.4, 1.0, fx, fz);
    // a line of door lamps
    for (let d = 0; d < 3; d++) {
      const along = (d - 1) * (carLen - 4) / 2.2;
      kit.emissive(PAL.green, 2.4, cx, cz).boxAt(cx + fx * 0.6 + tx * along, cy + 1.7, cz + fz * 0.6 + tz * along, 0.1, 0.1, 0.1, yaw);
    }
    if (c === 0) {
      // the head of the train: a cold lamp and a light under the vault
      kit.emissive(PAL.ice, 4.4, cx, cz).boxAt(cx - tx * (carLen / 2 - 0.5), cy + 0.2, cz - tz * (carLen / 2 - 0.5), 1.0, 0.5, 0.2, yaw);
      ctx.lights.add({
        x: cx + fx * 1.4, y: cy + 1.2, z: cz + fz * 1.4, color: '#bfeaff', intensity: 700, distance: 46, volumetric: 0.5,
        pulse: (t) => 0.82 + 0.18 * Math.sin(t * TAU * KOW_RATES.lanternSwellHz),
      });
    }
  }

  // ── the escalator running down into the flood (right wall) ──
  {
    const s0 = 1640; const s1 = 1690;
    const a = edgeAt(spline, s0, 1, -0.6, {} as EdgePoint); const b = edgeAt(spline, s1, 1, -0.6, {} as EdgePoint);
    if (dressable(ctx, s0, 1, true) && dressable(ctx, s1, 1, true)) {
      const ya = a.water + 7.5; const yb = b.water - 1.5;
      const dx = b.x - a.x; const dz = b.z - a.z; const len = Math.hypot(dx, dz);
      const pitch = -Math.atan2(ya - yb, len);
      const mx = (a.x + b.x) / 2; const mz = (a.z + b.z) / 2;
      const fx = -Math.cos(a.yaw); const fz = Math.sin(a.yaw);
      box(kit.surface('paintedSteel', mx, mz), mx + fx * 0.1, (ya + yb) / 2, mz + fz * 0.1, 1.2, 0.7, Math.hypot(len, ya - yb), a.yaw, pitch);
      for (const off of [-0.5, 0.5]) {
        const rx = Math.cos(a.yaw) * off; const rz = -Math.sin(a.yaw) * off;
        kit.emissive(PAL.amber, 2.8, mx, mz).boxAt(mx + fx * 0.1 + rx, (ya + yb) / 2 + 0.7, mz + fz * 0.1 + rz, 0.08, 0.08, Math.hypot(len, ya - yb), a.yaw, pitch);
      }
      // landing and a lit sign
      box(kit.surface('concrete', a.x, a.z), a.x + fx * 0.1, ya - 0.2, a.z + fz * 0.1, 1.2, 0.5, 4, a.yaw);
      box(kit.emissive(PAL.green, 2.8, a.x, a.z), a.x + fx * 0.6, ya + 2.2, a.z + fz * 0.6, 0.2, 0.9, 2.4, a.yaw);
    }
  }

  // ── metro-entrance arches over the torrent and the escalator rise ──
  const arch = ctx.fx.pulseStrip(PAL.cyan, KOW_RATES.gantryChaseHz, 3.0);
  const archPink = ctx.fx.pulseStrip(PAL.pink, KOW_RATES.gantryChaseHz * 0.8, 3.0);
  let n = 0;
  for (let s = 1075; s < 1330; s += 62, n++) spanBeam(ctx, s, { height: 11, strip: n % 2 ? archPink : arch, line: n % 2 ? PAL.pink : PAL.cyan });
  for (let s = 1750; s < 1910; s += 53, n++) spanBeam(ctx, s, { height: 10, strip: n % 2 ? archPink : arch, line: n % 2 ? PAL.pink : PAL.cyan });
};
