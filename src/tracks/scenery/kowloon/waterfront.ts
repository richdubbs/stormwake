/**
 * THE HARBOUR FRONT of the leap landing basin (main loop s 3745 to 4160). The basin is 80 m of open water, so what fills it has to
 * be tall and bright enough to read across it and to lie in its reflections: a great observation wheel on a pontoon ahead of the
 * leap, a three-tier floating restaurant strung with lanterns on the inside of the bend, and lit channel buoys riding just outside
 * both edges of the water. Nothing here stands inside the channel, nothing moves, and no lamp changes: it cannot flicker.
 */
import type { SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { ball, leanAt, L, staticDraw, type Draw, type PaintName } from './city/draw';
import { at, face, frame, lamp, lanternString, loft, member, part, plate, type Glow, type Section } from './city/models';
import { bar } from './secrets/kit';
import { PAL, edgeAt, type EdgePoint } from './kit';
import { BASIN, COASTER_S, KERB_OUT, PALACE_S, WHEEL_S } from './basin';

type P3 = [number, number, number];

/**
 * The observation wheel: a pontoon on piles, two A-frames, twin rims on spokes, eighteen lit cabins and a rim of coloured tube.
 * (nx, nz) is the horizontal direction its face looks.
 */
function wheel(draw: Draw, glow: Glow, x: number, deck: number, z: number, nx: number, nz: number): void {
  const ax = -nz; const az = nx; // along the wheel's plane
  const R = 21; const hub = deck + R + 3.4;
  const P = (a: number, y: number, n: number): P3 => [x + ax * a + nx * n, y, z + az * a + nz * n];
  const beam = (paint: PaintName, p: P3, q: P3, w: number): void => draw.beam(L.plain, paint, p[0], p[1], p[2], q[0], q[1], q[2], w);
  const yaw = Math.atan2(nx, nz);
  // the pontoon and its piles
  draw.box(L.deck, 'asphalt', x, deck - 0.5, z, 30, 1.0, 12, yaw);
  draw.box(L.hazard, 'concrete', ...P(0, deck - 0.5, 6.1), 30.2, 0.5, 0.16, yaw);
  for (const a of [-13, -4.5, 4.5, 13]) for (const n of [-4.8, 4.8]) beam('rust', P(a, -4, n), P(a, deck - 0.9, n), 0.9);
  bar(glow(PAL.amber, 2.6, x, z), ...P(-14.8, deck + 0.12, 6.0), ...P(14.8, deck + 0.12, 6.0), 0.16, 0.16);
  // the booking hall on the pontoon
  const hall = P(0, deck + 1.5, -2.6);
  draw.box(L.shopfront, 'cream', hall[0], hall[1], hall[2], 11, 3, 4.4, yaw);
  draw.box(L.corrugated, 'red', hall[0], deck + 3.25, hall[2], 12.4, 0.5, 5.6, yaw);
  // two A-frames and the axle
  for (const n of [-3.1, 3.1]) {
    for (const a of [-10.5, 10.5]) beam('white', P(a, deck, n * 1.35), P(0, hub, n), 0.95);
    beam('white', P(-5.2, deck + (hub - deck) * 0.5, n * 1.17), P(5.2, deck + (hub - deck) * 0.5, n * 1.17), 0.45);
  }
  beam('steel', P(0, hub, -3.6), P(0, hub, 3.6), 1.7);
  // rims, spokes, cabins
  const N = draw.lite ? 24 : 36;
  const ring = (r: number, i: number, n: number): P3 => { const t = (i / N) * Math.PI * 2; return P(Math.cos(t) * r, hub + Math.sin(t) * r, n); };
  const tube: ReadonlyArray<readonly [string, number]> = [[PAL.cyan, 2.1], [PAL.pink, 2.1], [PAL.amber, 2.6]];
  for (let i = 0; i < N; i++) {
    for (const n of [-1.25, 1.25]) beam('silver', ring(R, i, n), ring(R, i + 1, n), 0.36);
    beam('steel', ring(R - 3.2, i, 0), ring(R - 3.2, i + 1, 0), 0.2);
    const [col, k] = tube[Math.floor(i / 4) % 3]!;
    bar(glow(col, k, x, z), ...ring(R + 0.12, i, 1.52), ...ring(R + 0.12, i + 1, 1.52), 0.36, 0.36);
    bar(glow(PAL.ice, 1.9, x, z), ...ring(R - 3.2, i + 0.18, 0.2), ...ring(R - 3.2, i + 0.82, 0.2), 0.09, 0.09);
  }
  for (let i = 0; i < N; i += 2) {
    for (const n of [-1.25, 1.25]) beam('silver', P(0, hub, n * 1.7), ring(R, i, n), 0.13);
    beam('steel', ring(R, i, -1.25), ring(R, i, 1.25), 0.24);
    if (i % 6 === 0) bar(glow(PAL.violet, 2.2, x, z), ...ring(2.8, i, 1.9), ...ring(R - 3.6, i, 1.5), 0.1, 0.1);
    // a cabin hung level under its pin
    const p = ring(R, i, 0);
    const y = p[1] - 1.75;
    draw.box(L.plain, 'white', p[0], y, p[2], 2.3, 1.9, 2.1, yaw);
    draw.box(L.plain, i % 4 ? 'red' : 'teal', p[0], y + 1.08, p[2], 2.55, 0.28, 2.35, yaw);
    beam('steel', p, [p[0], y + 1.1, p[2]], 0.18);
    for (const s of [-1, 1]) draw.panel(L.carWindows, 'cream', p[0] + nx * s * 1.07, y - 0.5, p[2] + nz * s * 1.07, nx * s, nz * s, 2.0, 1.15, (i % 8) + 0.1, 0.5, 1);
    leanAt(glow(tube[(i / 2) % 3]![0], tube[(i / 2) % 3]![1], x, z), p[0] + nx * 1.14, y - 0.78, p[2] + nz * 1.14, 2.1, 0.12, 0.08, yaw);
  }
  // the hub: a lit boss
  const h = P(0, hub, 3.85);
  glow(PAL.pink, 2.1, x, z).sphereAt(h[0], h[1], h[2], 1.35, 1.35, 1.35, 10, 6);
  for (let i = 0; i < 12; i++) {
    const t = (i / 12) * Math.PI * 2; const u = ((i + 1) / 12) * Math.PI * 2;
    bar(glow(PAL.ice, 1.9, x, z), ...P(Math.cos(t) * 2.6, hub + Math.sin(t) * 2.6, 3.7), ...P(Math.cos(u) * 2.6, hub + Math.sin(u) * 2.6, 3.7), 0.18, 0.18);
  }
}

/** The floating restaurant: a lacquered barge, three diminishing floors under green tiled roofs with lifted corners, lantern strings. */
function palace(draw: Draw, glow: Glow, x: number, y: number, z: number, yaw: number, rich: boolean): void {
  // local -Z points along travel, local -X toward the channel
  const m = frame(x, y, z, yaw);
  part(draw, m, L.planks, 'brick', 0, 0.35, 0, 13, 2.0, 32);
  part(draw, m, L.planks, 'brick', 0, 0.55, -17, 9.5, 1.6, 2.4);
  part(draw, m, L.planks, 'brick', 0, 0.55, 17, 9.5, 1.6, 2.4);
  part(draw, m, L.plain, 'craneYellow', 0, 1.3, 0, 13.3, 0.22, 32.3);
  part(draw, m, L.deck, 'asphalt', 0, 1.44, 0, 12.6, 0.1, 31.6);
  for (const s of [-1, 1]) lamp(glow, m, PAL.amber, 2.6, s * 6.68, 0.98, 0, 0.08, 0.14, 31);
  const floors: ReadonlyArray<readonly [number, number, number, number, string, number]> = [
    // base, width, length, height, eave colour, intensity
    [1.45, 9.8, 26, 3.7, PAL.amber, 2.6], [6.05, 7.2, 19, 2.9, PAL.pink, 2.1], [9.9, 4.8, 10.5, 2.6, PAL.amber, 2.6],
  ];
  floors.forEach(([base, w, len, h, eave, k], i) => {
    part(draw, m, L.plain, 'brick', 0, base + h / 2, 0, w - 0.5, h, len - 0.5);
    for (const s of [-1, 1] as const) {
      face(draw, m, L.shopfront, 'cream', [s * (w / 2 - 0.22), base + 0.15, s * (len / 2 - 0.4)], [s * (w / 2 - 0.22), base + 0.15, -s * (len / 2 - 0.4)], [s * (w / 2 - 0.22), base + h - 0.45, s * (len / 2 - 0.4)], [s * (w / 2 - 0.22), base + h - 0.45, -s * (len / 2 - 0.4)], [s, 0, 0], [i * 3, 0.2, i * 3 + len - 0.8, 3.5]);
      face(draw, m, L.shopfront, 'cream', [-s * (w / 2 - 0.4), base + 0.15, s * (len / 2 - 0.22)], [s * (w / 2 - 0.4), base + 0.15, s * (len / 2 - 0.22)], [-s * (w / 2 - 0.4), base + h - 0.45, s * (len / 2 - 0.22)], [s * (w / 2 - 0.4), base + h - 0.45, s * (len / 2 - 0.22)], [0, 0, s], [i * 5 + 1, 0.2, i * 5 + w + 0.2, 3.5]);
      // red lacquer columns standing proud of the glazing, and a gallery rail
      for (let c = 0; c <= 6; c++) part(draw, m, L.plain, 'busRed', s * (w / 2 + 0.12), base + h / 2, -len / 2 + (len * c) / 6, 0.3, h, 0.3);
      part(draw, m, L.plain, 'craneYellow', s * (w / 2 + 0.55), base + 0.95, 0, 0.12, 0.12, len + 0.6);
    }
    // the roof: two tiled slopes to a gilded ridge, lamps under the eaves, the corners lifted
    const ry = base + h; const rw = w / 2 + 1.7; const rl = len + 2.6;
    for (const s of [-1, 1] as const) {
      part(draw, m, L.corrugated, 'green', s * rw * 0.5, ry + 0.4, 0, rw + 0.1, 0.28, rl, 0, 0, -s * 0.3);
      lamp(glow, m, eave, k, s * (rw - 0.05), ry - 0.18, 0, 0.1, 0.12, rl - 0.4);
      for (const e of [-1, 1] as const) {
        member(draw, m, L.plain, 'craneYellow', [s * (rw - 0.6), ry + 0.02, e * (rl / 2 - 0.5)], [s * (rw + 0.75), ry + 0.95, e * (rl / 2 + 0.65)], 0.28, 0.22);
        lamp(glow, m, PAL.red, 3.0, s * (rw + 0.78), ry + 1.02, e * (rl / 2 + 0.68), 0.3, 0.3, 0.3);
      }
    }
    for (const e of [-1, 1] as const) lamp(glow, m, eave, k, 0, ry - 0.12, e * (rl / 2 - 0.05), rw * 1.7, 0.12, 0.1);
    part(draw, m, L.plain, 'craneYellow', 0, ry + 0.98, 0, 0.5, 0.34, rl - 0.2);
    if (i < 2) lanternString(glow, draw, at(m, -rw - 0.1, ry - 0.2, -rl / 2 + 0.4), at(m, -rw - 0.1, ry - 0.2, rl / 2 - 0.4), 0.35, rich ? 11 : 6, ['#ff5a2a'], 0.34, false);
  });
  part(draw, m, L.plain, 'craneYellow', 0, 14.2, 0, 0.34, 2.2, 0.34);
  lamp(glow, m, PAL.red, 3.0, 0, 15.45, 0, 0.5, 0.5, 0.5);
  // the name board on the end the boats come to, and a tall sign on the channel side
  part(draw, m, L.plain, 'black', 0, 7.15, 13.4, 6.8, 2.1, 0.3);
  face(draw, m, L.signs, 'neonYellow', [-3.2, 6.3, 13.58], [3.2, 6.3, 13.58], [-3.2, 8.0, 13.58], [3.2, 8.0, 13.58], [0, 0, 1], [0, 1, 4, 2]);
  part(draw, m, L.plain, 'black', -6.3, 6.4, 14.6, 0.4, 9.4, 2.1);
  face(draw, m, L.signs, 'neonPink', [-6.54, 1.9, 13.75], [-6.54, 1.9, 15.45], [-6.54, 10.9, 13.75], [-6.54, 10.9, 15.45], [-1, 0, 0], [2, 0, 3, 5.3]);
  face(draw, m, L.signs, 'neonPink', [-7.2, 1.9, 15.68], [-5.4, 1.9, 15.68], [-7.2, 10.9, 15.68], [-5.4, 10.9, 15.68], [0, 0, 1], [3, 0, 4, 5]);
}

/**
 * A laden coaster at anchor past the pier: a high red-and-black hull, three bays of containers, a lit bridge house and funnel at
 * the stern that the boats come to, deck floods and a riding light. It lies on the open sea beyond the bank's banked water, so its
 * freeboard is tall: what shows over the kerb is deck cargo and the house.
 */
function coaster(draw: Draw, glow: Glow, x: number, z: number, yaw: number, rich: boolean): void {
  // local -Z points along travel, local +X toward the channel
  const m = frame(x, 0, z, yaw);
  const hull = (k: number, top: number): ReadonlyArray<readonly [number, number]> => [[5.8 * k, top], [5.6 * k, 2.2], [3.8 * k, -1], [-3.8 * k, -1], [-5.6 * k, 2.2], [-5.8 * k, top]];
  const secs: Section[] = [{ z: -25, pts: hull(0.1, 8.4) }, { z: -19, pts: hull(0.78, 7.4) }, { z: -12, pts: hull(1, 6.6) }, { z: 17, pts: hull(1, 6.6) }, { z: 22, pts: hull(0.88, 7.2) }];
  loft(draw, m, L.hull, 'shipRed', secs);
  plate(draw, m, L.hull, 'shipBlack', secs[4]!.pts, 21.9, 0.2);
  part(draw, m, L.deck, 'shipDeck', 0, 6.66, 2.5, 11.2, 0.14, 29);
  for (const s of [-1, 1]) {
    part(draw, m, L.plain, 'shipWhite', s * 5.78, 6.5, 2.5, 0.14, 0.34, 29);
    lamp(glow, m, PAL.amber, 2.6, s * 5.9, 6.05, 2.5, 0.08, 0.12, 28);
  }
  // her name along the side that faces the channel
  face(draw, m, L.signs, 'neonIce', [5.92, 3.5, 10], [5.92, 3.5, -6], [5.92, 5.5, 10], [5.92, 5.5, -6], [1, 0, 0], [2, 1, 10, 2]);
  // deck cargo: three bays, three abreast, stepped
  const paints = ['red', 'blue', 'green', 'orange', 'teal', 'yellow', 'white', 'rust'] as const;
  let k = 0;
  for (let bay = 0; bay < 3; bay++) {
    for (let row = -1; row <= 1; row++) {
      const tiers = 1 + ((bay * 5 + row * 3 + 7) % 3);
      for (let t = 0; t < tiers; t++, k++) {
        const y = 8.05 + t * 2.62; const zz = -10.4 + bay * 6.5; const paint = paints[(k * 3 + bay) % paints.length]!;
        part(draw, m, L.container, paint, row * 3.1, y, zz, 2.9, 2.56, 6.2);
        part(draw, m, L.containerEnd, paint, row * 3.1, y, zz + 3.12, 2.9, 2.56, 0.06);
      }
    }
  }
  // the house at the stern: two decks of lit windows, the bridge with its wings, funnel and masts
  part(draw, m, L.plain, 'shipWhite', 0, 10.2, 14.6, 9.4, 7, 6.2);
  for (const y of [7.7, 10.6]) {
    face(draw, m, L.carWindows, 'cream', [-4.5, y, 17.73], [4.5, y, 17.73], [-4.5, y + 1.3, 17.73], [4.5, y + 1.3, 17.73], [0, 0, 1], [0.2, 0.55, 9.2, 1.62]);
    for (const s of [-1, 1] as const) face(draw, m, L.carWindows, 'cream', [s * 4.73, y, 14.6 + s * 2.9], [s * 4.73, y, 14.6 - s * 2.9], [s * 4.73, y + 1.3, 14.6 + s * 2.9], [s * 4.73, y + 1.3, 14.6 - s * 2.9], [s, 0, 0], [2.1, 0.55, 7.9, 1.62]);
    part(draw, m, L.plain, 'shipWhite', 0, y + 1.55, 14.8, 10.4, 0.2, 7.2);
  }
  part(draw, m, L.plain, 'shipWhite', 0, 14.6, 13.4, 13.2, 1.9, 3.4);
  face(draw, m, L.carWindows, 'cream', [-6.4, 14.1, 15.13], [6.4, 14.1, 15.13], [-6.4, 15.3, 15.13], [6.4, 15.3, 15.13], [0, 0, 1], [0, 0.55, 12.8, 1.62]);
  part(draw, m, L.plain, 'shipBlack', 0, 15.65, 13.4, 13.6, 0.2, 3.8);
  part(draw, m, L.plain, 'shipYellow', 0, 17.3, 11.9, 2.6, 3.2, 2.8);
  part(draw, m, L.plain, 'shipBlack', 0, 19.2, 11.9, 2.7, 0.7, 2.9);
  member(draw, m, L.plain, 'shipWhite', [0, 15.6, 14.6], [0, 22.6, 14.6], 0.22);
  member(draw, m, L.plain, 'shipWhite', [-2.4, 20.4, 14.6], [2.4, 20.4, 14.6], 0.14);
  lamp(glow, m, PAL.red, 3.0, 0, 22.8, 14.6, 0.42, 0.42, 0.42);
  lamp(glow, m, PAL.cyan, 2.1, 6.75, 15.0, 13.4, 0.3, 0.4, 0.6);
  lamp(glow, m, PAL.red, 3.0, -6.75, 15.0, 13.4, 0.3, 0.4, 0.6);
  member(draw, m, L.plain, 'shipWhite', [0, 7, -19.5], [0, 17.5, -19.5], 0.26);
  lamp(glow, m, PAL.ice, 4.2, 0, 17.7, -19.5, 0.42, 0.42, 0.42);
  if (rich) lanternString(glow, draw, at(m, 0, 17.4, -19.5), at(m, 0, 22.2, 14.6), 1.6, 12, ['#ffd9a0'], 0.24, false);
}

/** A channel buoy: a float, a tapered cage and a steady lamp. */
function buoy(draw: Draw, glow: Glow, x: number, y: number, z: number, side: -1 | 1): void {
  const col = side < 0 ? PAL.cyan : PAL.pink;
  draw.cyl(L.plain, 'black', x, y - 0.35, z, 0.62, 0.68, 0.75, 7, 'top');
  draw.cyl(L.hazard, 'concrete', x, y + 0.4, z, 0.52, 0.45, 0.28, 7, 'none');
  draw.cyl(L.plain, side < 0 ? 'green' : 'red', x, y + 0.68, z, 0.43, 0.16, 1.2, 7, 'none');
  ball(glow(col, 2.1, x, z), draw.lite, x, y + 2.15, z, 0.27, 0.34, 0.27, 7, 4);
  leanAt(glow(col, 2.1, x, z), x, y + 0.14, z, 1.42, 0.1, 1.42);
}

export const buildKowloonWaterfront: SceneryModule = (ctx) => {
  const { spline } = ctx;
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const e = {} as EdgePoint;

  // ── the observation wheel, its face turned to the boats coming off the leap ──
  {
    const w = edgeAt(spline, WHEEL_S, -1, 25, e);
    const x = w.x; const z = w.z; const deck = w.water + 0.7;
    const from = spline.sampleAt(0, WHEEL_S - 92, 0, createTrackSample());
    const dx = from.cx - x; const dz = from.cz - z; const d = Math.hypot(dx, dz) || 1;
    const nx = dx / d; const nz = dz / d;
    wheel(draw, glow, x, deck, z, nx, nz);
    ctx.lights.add({ x: x + nx * 11, y: deck + 15, z: z + nz * 11, color: '#ff9ad2', intensity: 2400, distance: 62, volumetric: 0.35 });
  }

  // ── the floating restaurant ──
  {
    const p = edgeAt(spline, PALACE_S, 1, KERB_OUT + 11.6, e);
    const y = Math.max(0, p.water);
    palace(draw, glow, p.x, y, p.z, p.yaw, rich);
    const lx = p.x - p.rx * 10; const lz = p.z - p.rz * 10;
    ctx.lights.add({ x: lx, y: y + 6.5, z: lz, color: '#ffb877', intensity: 1300, distance: 46, volumetric: 0.2 });
  }

  // ── the coaster at anchor ──
  {
    const p = edgeAt(spline, COASTER_S, -1, 17, e);
    coaster(draw, glow, p.x, p.z, p.yaw, rich);
    const lx = p.x + p.rx * 10 - p.tx * 14; const lz = p.z + p.rz * 10 - p.tz * 14;
    ctx.lights.add({ x: lx, y: 17, z: lz, color: '#dfeeff', intensity: 900, distance: 52, volumetric: 0.2 });
  }

  // ── channel buoys, just outside the water the boats use ──
  for (const side of [-1, 1] as const) {
    for (let s = BASIN[0] + (side < 0 ? 22 : 7); s < BASIN[1]; s += 31) {
      const p = edgeAt(spline, s, side, 0.8, e);
      buoy(draw, glow, p.x, p.water, p.z, side);
    }
  }
};
