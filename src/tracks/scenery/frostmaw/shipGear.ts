/**
 * The icebreaker's deck equipment, in the ship's own frame: the forecastle (windlass, chain, capstans, bollards, braced
 * breakwater, foremast), the working deck (hatches, lattice cranes with falls, drums, netted and sheeted cargo, spare propeller
 * blades on their cradles), the reactor housing of the nuclear ship or the laboratory of the research ship, enclosed lifeboats in
 * davits, the helicopter deck and the stern gear.
 */
import type { Hull } from './shipHull';
import { container, netted, sheeted } from './shipCargo';
import { stair, trefoil, type HousePlan } from './shipHouse';
import { COAT, type Coat } from './shipPaint';
import { GLOW, add, faceBasis, lerp3, mul, norm, cross, sub, type V, type Yard } from './shipYard';

const HALF_PI = Math.PI / 2;

/** Deck level on the centre line at ship z. */
const deck = (hull: Hull, z: number): number => hull.sheer(z) + 0.12;

function bollards(y: Yard, x: number, at: number, z: number): void {
  y.box('fit', COAT.dark, x, at + 0.08, z, 0.62, 0.16, 1.5);
  for (const dz of [-0.45, 0.45]) {
    y.cyl('fit', COAT.black, x, at + 0.1, z + dz, 0.2, 0.17, 0.62, y.seg(8, 5), 'none');
    y.cyl('fit', COAT.grey, x, at + 0.68, z + dz, 0.26, 0.24, 0.12, y.seg(8, 5), 'top');
  }
}

/** A winch drum lying across the ship. */
function winch(y: Yard, x: number, at: number, z: number, r: number, wide: number, coat: Coat = COAT.dark): void {
  const seg = y.seg(12, 7);
  y.box('fit', COAT.dark, x, at + 0.14, z, wide + 0.7, 0.28, r * 2.4);
  for (const s of [-1, 1]) {
    y.box('fit', coat, x + s * (wide / 2 + 0.16), at + r * 0.75, z, 0.22, r * 1.5, r * 1.5);
    y.cyl('fit', COAT.grey, x + s * wide * 0.4 - 0.07, at + r + 0.28, z, r * 1.12, r * 1.12, 0.14, seg, 'both', 0, 0, -HALF_PI);
  }
  y.cyl('fit', COAT.black, x - wide / 2, at + r + 0.28, z, r * 0.7, r * 0.7, wide, seg, 'both', 0, 0, -HALF_PI);
}

function vent(y: Yard, x: number, at: number, z: number, r: number): void {
  y.cyl('fit', COAT.white, x, at, z, r * 0.55, r * 0.55, r * 2.2, 8, 'none');
  y.sphere('fit', COAT.grey, x, at + r * 2.2, z, r, r * 0.55, r, y.seg(10, 6), y.seg(6, 4), 0, HALF_PI * 1.15);
  y.cyl('fit', COAT.red, x, at + r * 2.02, z, r * 0.92, r * 0.92, r * 0.16, 10, 'none');
}

function drum(y: Yard, x: number, at: number, z: number, coat: Coat): void {
  const seg = y.seg(10, 6);
  y.cyl('fit', coat, x, at, z, 0.42, 0.42, 1.1, seg, 'top');
  for (const h of [0.32, 0.8]) y.cyl('fit', COAT.dark, x, at + h, z, 0.45, 0.45, 0.07, seg, 'none');
}

function forecastle(y: Yard, hull: Hull, big: boolean): void {
  const L = hull.L;
  const k = big ? 1 : 0.66;
  // the anchor windlass and the chains forward to their pipes
  const zw = -0.382 * L;
  const dw = deck(hull, zw);
  winch(y, -1.5 * k, dw, zw, 0.58 * k, 1.15 * k, COAT.yellow);
  winch(y, 1.5 * k, dw, zw, 0.58 * k, 1.15 * k, COAT.yellow);
  y.box('fit', COAT.yellow, 0, dw + 0.62 * k, zw, 1.15 * k, 0.95 * k, 1.3 * k);
  const zp = -0.432 * L;
  for (const s of [-1, 1]) {
    const a: V = [s * 1.5 * k, deck(hull, zw) + 0.5 * k, zw - 0.7 * k];
    const b: V = [s * 1.15 * k, deck(hull, zp) + 0.16, zp];
    const links = y.tier === 2 ? 14 : 5;
    for (let i = 0; i < links; i++) {
      const p = lerp3(a, b, (i + 0.5) / links);
      y.box('fit', COAT.black, p[0], p[1] - 0.12 * Math.sin((Math.PI * (i + 0.5)) / links), p[2], i % 2 ? 0.3 : 0.12, i % 2 ? 0.12 : 0.3, (Math.abs(a[2] - b[2]) / links) * 0.92);
    }
    y.cyl('fit', COAT.dark, b[0], b[1] - 0.18, b[2], 0.4 * k, 0.34 * k, 0.36, 10, 'top');
  }
  for (const z of [-0.425 * L, -0.352 * L, -0.292 * L]) {
    for (const s of [-1, 1]) bollards(y, s * Math.max(0.9, hull.deckHalf(z) - 0.95), deck(hull, z) - 0.1, z);
  }
  for (const s of [-1, 1]) {
    const z = -0.343 * L;
    const x = s * (big ? 3.4 : 2.2);
    y.cyl('fit', COAT.dark, x, deck(hull, z) - 0.06, z, 0.5 * k, 0.28 * k, 0.75 * k, y.seg(10, 6), 'none');
    y.cyl('fit', COAT.grey, x, deck(hull, z) - 0.06 + 0.75 * k, z, 0.46 * k, 0.4 * k, 0.16, y.seg(10, 6), 'top');
    vent(y, s * 2.3 * k, deck(hull, -0.405 * L) - 0.05, -0.405 * L, 0.42 * k);
    if (y.tier === 2) {
      for (let i = 0; i < 3; i++) y.g('fit', COAT.wood).torus(y.F.m(s * (big ? 4.4 : 2.6), deck(hull, -0.372 * L) + i * 0.13, -0.368 * L), 0.55 * k - i * 0.09, 0.08, 12, 4);
    }
  }
  // the breakwater: a low V of plate that throws green water off the deck, capped, with its freeing slots and the deep
  // brackets that brace it from behind
  const za = -0.29 * L;
  const zb = -0.268 * L;
  for (const s of [-1, 1]) {
    const x = s * (hull.deckHalf(zb) - 0.7);
    const a: V = [0, deck(hull, za), za];
    const b: V = [x, deck(hull, zb) - 0.1, zb];
    y.bar('shell', COAT.red, add(a, [0, 0.55, 0]), add(b, [0, 0.55, 0]), 0.16, 1.1);
    y.bar('fit', COAT.grey, add(a, [0, 1.14, 0]), add(b, [0, 1.14, 0]), 0.34, 0.09);
    const along = norm(sub(b, a));
    const aft: V = norm([-s * (zb - za), 0, Math.abs(x)]);
    const braces = y.tier === 2 ? 6 : 3;
    for (let i = 0; i < braces; i++) {
      const p = lerp3(a, b, (i + 0.55) / braces);
      const foot = add(p, mul(aft, 0.08));
      const high = add(foot, [0, 1.0, 0]);
      const toe = add(p, mul(aft, 0.84));
      for (const e of [-0.055, 0.055]) {
        const o = mul(along, e);
        y.faces('fit', COAT.red, [add(foot, o), add(toe, o), add(high, o)]);
      }
      y.bar('fit', COAT.dark, add(high, [0, 0.02, 0]), add(toe, [0, 0.05, 0]), 0.2, 0.07);
      const slot = add(lerp3(a, b, (i + 1) / (braces + 0.6)), mul(aft, -0.095));
      y.panel('fit', COAT.black, add(slot, [0, 0.16, 0]), mul(aft, -1), 0.62, 0.15);
    }
  }
  // the foremast with its floodlights
  const zm = -0.312 * L;
  const dm = deck(hull, zm) - 0.08;
  const top = dm + 8.6 * k;
  y.cyl('fit', COAT.dark, 0, dm, zm, 0.55 * k, 0.45 * k, 0.5, 10, 'top');
  y.strut('shell', COAT.white, [0, dm, zm], [0, top, zm], 0.27 * k, 0.12 * k, y.seg(8, 5), 'top');
  const cross6 = dm + 6.1 * k;
  y.strut('shell', COAT.white, [-1.7 * k, cross6, zm], [1.7 * k, cross6, zm], 0.1 * k, 0.1 * k, 5, 'both');
  for (const s of [-1, 1]) {
    y.floodlight([s * 1.45 * k, cross6 - 0.28, zm - 0.1], [s * 0.15, -0.55, -1], 0.5 * k);
    y.floodlight([s * 0.75 * k, cross6 - 0.28, zm + 0.1], [s * 0.15, -0.8, 1], 0.5 * k);
    y.wire([s * 1.65 * k, cross6, zm], [s * (hull.deckHalf(zm + 2.4) - 0.3), deck(hull, zm + 2.4) + 0.2, zm + 2.4], 0.028);
  }
  y.lamp(GLOW.amber, [0, top + 0.22, zm], 0.22 * k + 0.05);
  if (y.tier === 2) for (let h = dm + 0.6; h < cross6; h += 0.42) y.strut('fit', COAT.grey, [-0.18, h, zm + 0.28], [0.18, h, zm + 0.28], 0.025, 0.025, 3);
  // access hatch and the jackstaff at the very stem
  const zh = -0.347 * L;
  y.box('fit', COAT.grey, 0, deck(hull, zh) + 0.3, zh, 1.5 * k, 0.6, 1.3 * k);
  y.box('fit', COAT.dark, 0, deck(hull, zh) + 0.66, zh, 1.7 * k, 0.12, 1.5 * k);
  const zj = -0.486 * L;
  const jh = hull.sheer(zj) + hull.bulwark(zj);
  y.strut('fit', COAT.white, [0, jh - 0.4, zj], [0, jh + 2.3 * k, zj - 0.35], 0.08, 0.035, 5, 'top');
  y.lamp(GLOW.amber, [0, jh + 2.4 * k, zj - 0.36], 0.13);
  y.wire([0, jh + 2.2 * k, zj - 0.33], [0, top - 0.2, zm], 0.028, 0.3);
}

function hatch(y: Yard, hull: Hull, z: number, wide: number, long: number, cover: Coat): void {
  const d = deck(hull, z) - 0.06;
  y.box('shell', COAT.dark, 0, d + 0.4, z, wide, 0.8, long);
  y.box('shell', cover, 0, d + 0.95, z, wide - 0.3, 0.3, long - 0.3);
  const ribs = y.tier === 2 ? 5 : 3;
  for (let i = 0; i < ribs; i++) {
    const dz = -long / 2 + 0.45 + (i / (ribs - 1)) * (long - 0.9);
    y.box('fit', COAT.grey, 0, d + 1.14, z + dz, wide - 0.2, 0.12, 0.18);
  }
  if (y.tier < 2) return;
  for (const s of [-1, 1]) {
    for (let dz = -long / 2 + 0.5; dz < long / 2; dz += 1.3) y.box('fit', COAT.grey, s * (wide / 2 + 0.06), d + 0.55, z + dz, 0.14, 0.4, 0.22);
    y.icicles([s * (wide / 2 + 0.02), d + 0.8, z - long / 2], [s * (wide / 2 + 0.02), d + 0.8, z + long / 2], 0.4, 0.35, 0.5);
  }
}

/** A lattice crane on a pedestal: slewing house, luffing boom of three chords, A-frame, pendants and the hook on its fall. */
function crane(y: Yard, hull: Hull, x: number, z: number, tip: V, k: number, hook: number): void {
  const d = deck(hull, z) - 0.15;
  const top = d + 3.5 * k;
  const seg = y.seg(12, 7);
  y.cyl('shell', COAT.white, x, d, z, 0.82 * k, 0.68 * k, 3.5 * k, seg, 'none');
  y.cyl('fit', COAT.dark, x, top - 0.1, z, 0.95 * k, 0.95 * k, 0.3, seg, 'both');
  const dirx = tip[0] - x; const dirz = tip[2] - z;
  const yaw = Math.atan2(-dirx, -dirz);
  const f: V = norm([dirx, 0, dirz]);
  const r: V = [-f[2], 0, f[0]];
  const hc: V = [x - f[0] * 0.35 * k, top + 1.05 * k, z - f[2] * 0.35 * k];
  y.box('shell', COAT.yellow, hc[0], hc[1], hc[2], 1.95 * k, 1.7 * k, 2.35 * k, yaw);
  y.box('fit', COAT.dark, hc[0] - f[0] * 1.35 * k, hc[1] - 0.2, hc[2] - f[2] * 1.35 * k, 1.7 * k, 1.1 * k, 0.5 * k, yaw);
  const cab = add(hc, add(mul(r, 0.55 * k), mul(f, 1.2 * k)));
  y.window(cab, f, 0.62 * k, 0.78 * k, GLOW.work, false);
  y.window(add(hc, add(mul(r, 0.99 * k), mul(f, 0.4 * k))), r, 0.9 * k, 0.7 * k, GLOW.work, false);
  const pivot: V = add([x, top + 0.75 * k, z], mul(f, 0.95 * k));
  const along = norm(sub(tip, pivot));
  const up = norm(cross(r, along));
  const above = up[1] < 0 ? mul(up, -1) : up;
  const chord = (side: number, rise: number): [V, V] => [
    add(pivot, add(mul(r, side * 0.48 * k), mul(above, rise * 0.2 * k))),
    add(tip, add(mul(r, side * 0.17 * k), mul(above, rise * 0.1 * k))),
  ];
  const left = chord(-1, 0);
  const right = chord(1, 0);
  const ridge: [V, V] = [add(pivot, mul(above, 0.85 * k)), add(tip, mul(above, 0.3 * k))];
  for (const [a, b] of [left, right, ridge]) y.strut('shell', COAT.yellow, a, b, 0.12 * k, 0.1 * k, 4);
  const bays = y.tier === 2 ? 9 : y.tier === 1 ? 4 : 0;
  for (let i = 0; i < bays; i++) {
    const t0 = i / bays; const t1 = (i + 0.5) / bays; const t2 = (i + 1) / bays;
    const odd = i % 2 === 0;
    const base = odd ? left : right;
    const other = odd ? right : left;
    y.strut('fit', COAT.yellow, lerp3(base[0], base[1], t0), lerp3(other[0], other[1], t2), 0.045 * k, 0.045 * k, 3);
    for (const c of [left, right]) {
      y.strut('fit', COAT.yellow, lerp3(c[0], c[1], t0), lerp3(ridge[0], ridge[1], t1), 0.04 * k, 0.04 * k, 3);
      y.strut('fit', COAT.yellow, lerp3(ridge[0], ridge[1], t1), lerp3(c[0], c[1], t2), 0.04 * k, 0.04 * k, 3);
    }
  }
  const apex: V = [x - f[0] * 0.8 * k, top + 4.4 * k, z - f[2] * 0.8 * k];
  for (const s of [-1, 1]) {
    y.strut('shell', COAT.yellow, add(hc, add(mul(r, s * 0.75 * k), [0, 0.8 * k, 0])), apex, 0.11 * k, 0.09 * k, 4);
    y.strut('fit', COAT.yellow, add(hc, add(mul(r, s * 0.75 * k), add(mul(f, -1.05 * k), [0, 0.8 * k, 0]))), apex, 0.07 * k, 0.07 * k, 3);
    y.wire(apex, add(tip, mul(r, s * 0.12)), 0.035);
  }
  y.cyl('fit', COAT.grey, tip[0] - r[0] * 0.25, tip[1], tip[2] - r[2] * 0.25, 0.26 * k, 0.26 * k, 0.5 * k, 10, 'both', yaw, 0, -HALF_PI);
  const block: V = [tip[0], tip[1] - hook, tip[2]];
  y.wire([tip[0] - 0.1, tip[1], tip[2]], [block[0] - 0.1, block[1] + 0.3, block[2]], 0.028);
  y.wire([tip[0] + 0.1, tip[1], tip[2]], [block[0] + 0.1, block[1] + 0.3, block[2]], 0.028);
  y.box('fit', COAT.yellow, block[0], block[1], block[2], 0.52 * k, 0.62 * k, 0.34 * k, yaw);
  y.g('fit', COAT.black).torus(y.F.m(block[0], block[1] - 0.58 * k, block[2], 1, 1, 1, yaw, HALF_PI), 0.24 * k, 0.07 * k, 10, 4, Math.PI * 1.55);
  y.lamp(GLOW.amber, add(apex, [0, 0.16, 0]), 0.16 * k);
  y.floodlight(add(pivot, add(mul(f, 0.5), [0, -0.45, 0])), [f[0] * 0.4, -1, f[2] * 0.4], 0.46 * k);
  y.icicles(add(lerp3(pivot, tip, 0.15), [0, -0.1, 0]), add(lerp3(pivot, tip, 0.9), [0, -0.1, 0]), 0.42, 0.55, 0.55);
}

/**
 * A spare propeller blade lying on its timber cradle: a broad, cupped leaf of real thickness that twists from its root, the
 * root's bolting flange with its ring of studs, and the lashings over it.
 */
function blade(y: Yard, x: number, at: number, z: number, yaw: number): void {
  const fx = -Math.sin(yaw); const fz = -Math.cos(yaw);
  const ax = fz; const az = -fx; // across the blade
  const lift = 0.86;
  const pos = (d: number, a: number, h: number): V => [x + fx * d + ax * a, at + h, z + fz * d + az * a];
  // [distance from the root, half chord, pitch, thickness]
  const rows: Array<readonly [number, number, number, number]> = [
    [0.3, 0.3, 0.6, 0.3], [0.62, 0.52, 0.5, 0.24], [1.1, 0.8, 0.38, 0.19], [1.6, 0.9, 0.28, 0.15], [2.08, 0.8, 0.2, 0.11], [2.46, 0.54, 0.14, 0.075], [2.7, 0.18, 0.1, 0.04],
  ];
  const section = ([d, half, pitch, thick]: readonly [number, number, number, number]): V[] => {
    const skew = 0.26 * (d / 2.7) ** 2;
    const cup = (a: number): number => 0.13 * a * a;
    const point = (a: number, face: number): V => pos(d, a * half * Math.cos(pitch) + skew, lift + a * half * Math.sin(pitch) + cup(a) + face * thick * 0.5 * (1 - a * a) + 0.012 * face);
    return [point(-1, 1), point(-0.55, 1), point(0, 1), point(0.55, 1), point(1, 1), point(1, -1), point(0.55, -1), point(0, -1), point(-0.55, -1), point(-1, -1)];
  };
  y.sheet('fit', COAT.bronze, rows.map(section), true);
  // the root: a thick palm and its bolting flange with studs
  y.strut('fit', COAT.bronze, pos(-0.02, 0, lift), pos(0.42, 0, lift), 0.4, 0.34, 12, 'both');
  y.strut('fit', COAT.dark, pos(-0.2, 0, lift), pos(-0.02, 0, lift), 0.58, 0.58, 14, 'both');
  for (let i = 0; i < (y.tier === 0 ? 0 : 8); i++) {
    const t = (i / 8) * Math.PI * 2 + 0.3;
    const a = Math.cos(t) * 0.45; const h = lift + Math.sin(t) * 0.45;
    y.strut(y.tier === 2 ? 'trim' : 'fit', COAT.grey, pos(-0.2, a, h), pos(-0.31, a, h), 0.075, 0.065, y.tier === 2 ? 6 : 4, 'top');
  }
  // the cradle: two saddles of baulk timber with chocks, on sleepers
  for (const [d, half] of [[0.62, 0.62], [1.86, 0.86]] as const) {
    y.box('fit', COAT.wood, x + fx * d, at + 0.13, z + fz * d, half * 2.1, 0.26, 0.34, yaw);
    for (const s of [-1, 1]) y.bar('fit', COAT.wood, pos(d, s * half * 0.92, 0.2), pos(d, s * half * 0.6, d < 1 ? 0.72 + s * 0.1 : 0.7 + s * 0.14), 0.3, 0.22);
    y.box('fit', COAT.wood, x + fx * d, at + 0.43, z + fz * d, 0.5, 0.36, 0.3, yaw);
    // the lashing over the blade
    y.wire(pos(d + 0.05, -half - 0.32, 0.04), pos(d + 0.05, -half * 0.6, lift + 0.02), 0.03, 0, COAT.black);
    y.wire(pos(d + 0.05, -half * 0.6, lift + 0.02), pos(d + 0.05, half * 0.2, lift + 0.2), 0.03, 0, COAT.black);
    y.wire(pos(d + 0.05, half * 0.2, lift + 0.2), pos(d + 0.05, half + 0.32, 0.04), 0.03, 0, COAT.black);
  }
}

function workingDeck(y: Yard, hull: Hull, big: boolean): void {
  const L = hull.L;
  if (big) {
    hatch(y, hull, -0.222 * L, 6.4, 6.4, COAT.tarp);
    hatch(y, hull, -0.122 * L, 6.4, 6.0, COAT.red);
    const zc = -0.17 * L;
    crane(y, hull, -4.9, zc, [-1.5, deck(hull, zc) + 10.4, -0.278 * L], 1, 4.2);
    crane(y, hull, 4.9, zc, [2.6, deck(hull, zc) + 4.7, -0.083 * L], 1, 0.9);
    // the cradle the stowed boom rests in
    const zr = -0.088 * L;
    for (const s of [-0.9, 0.9]) y.strut('fit', COAT.dark, [2.78 + s, deck(hull, zr) - 0.1, zr], [2.78 + s * 0.45, deck(hull, zr) + 4.1, zr], 0.14, 0.14, 5);
    y.box('fit', COAT.dark, 2.78, deck(hull, zr) + 4.1, zr, 1.4, 0.28, 0.45);
    const zd = -0.232 * L;
    let i = 0;
    for (const [dx, dz] of [[0, 0], [0.9, 0.15], [0.1, 0.95], [1.0, 1.1], [0.35, 1.95], [0.5, 0.5]] as const) {
      drum(y, 4.9 + dx, deck(hull, zd) - 0.12 + (i === 5 ? 1.1 : 0), zd + dz, i++ % 3 === 0 ? COAT.yellow : i % 3 === 1 ? COAT.red : COAT.tarp);
    }
    blade(y, -5.25, deck(hull, -0.199 * L) - 0.13, -0.199 * L, Math.PI);
    blade(y, -5.25, deck(hull, -0.139 * L) - 0.13, -0.139 * L, 0);
    // cargo: a netted stack and sheeted stores abreast the after hatch, either side
    netted(y, -5.2, deck(hull, -9.4) - 0.13, -9.5, 2.0, 2.6, 0.08);
    sheeted(y, 5.15, deck(hull, -12.4) - 0.13, -12.5, 1.9, 2.9, 1.45, -0.05, COAT.canvas);
    netted(y, 5.2, deck(hull, -8.9) - 0.13, -8.9, 1.8, 1.7, -0.12);
    for (const s of [-1, 1]) winch(y, s * 3.6, deck(hull, -0.257 * L) - 0.1, -0.257 * L, 0.48, 1.1, COAT.red);
    // pipe runs along both waterways
    if (y.tier === 2) {
      for (const s of [-1, 1]) {
        for (let z = -0.26 * L; z < 0.07 * L; z += 3.6) {
          y.box('fit', COAT.dark, s * (hull.deckHalf(z) - 0.62), deck(hull, z) + 0.02, z, 0.3, 0.3, 0.2);
        }
        y.strut('fit', COAT.red, [s * (hull.deckHalf(-26) - 0.62), deck(hull, -26) + 0.24, -0.26 * L], [s * (hull.deckHalf(7) - 0.62), deck(hull, 7) + 0.24, 0.07 * L], 0.1, 0.1, 5);
      }
    }
  } else {
    hatch(y, hull, -0.19 * L, 4.0, 4.4, COAT.tarp);
    crane(y, hull, 3.15, -0.12 * L, [0.2, deck(hull, -0.2 * L) + 6, -0.3 * L], 0.62, 2.4);
    netted(y, -3.1, deck(hull, -0.13 * L) - 0.12, -0.13 * L, 1.5, 2.1, 0.1);
    for (const [x, dz] of [[-3.3, 0], [-2.55, 0.35], [-3.2, 0.8]] as const) drum(y, x, deck(hull, -0.21 * L) - 0.12, -0.21 * L + dz, dz > 0.5 ? COAT.yellow : COAT.red);
  }
}

type Outline = Array<[number, number]>;
const octagon = (w: number, l: number, c: number, z: number): Outline =>
  [[-w + c, z - l], [w - c, z - l], [w, z - l + c], [w, z + l - c], [w - c, z + l], [-w + c, z + l], [-w, z + l - c], [-w, z - l + c]];

/** Quads between two outlines of equal length (the faces of a faceted frustum). */
function facets(y: Yard, coat: Coat, lower: Outline, y0: number, upper: Outline, y1: number): void {
  const n = lower.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    y.quad('shell', coat, [lower[j]![0], y0, lower[j]![1]], [lower[i]![0], y0, lower[i]![1]], [upper[i]![0], y1, upper[i]![1]], [upper[j]![0], y1, upper[j]![1]]);
  }
}

/** The reactor compartment's casing: a bolted, ribbed octagonal shield with a faceted removable lid and its coolant mains. */
function reactor(y: Yard, hull: Hull, plan: HousePlan): void {
  const zc = -0.016 * hull.L;
  const d = deck(hull, zc) - 0.14;
  const plinth = octagon(6.15, 6.3, 2.2, zc);
  y.prism('shell', COAT.dark, plinth, d, d + 0.72);
  const low = octagon(5.35, 5.5, 2.15, zc);
  const high = octagon(4.95, 5.1, 2.0, zc);
  const y0 = d + 0.72;
  const y1 = d + 3.85;
  facets(y, COAT.white, low, y0, high, y1);
  low.forEach(([x, z], i) => {
    const [ux, uz] = high[i]!;
    y.bar('fit', COAT.dark, [x * 1.012, y0, zc + (z - zc) * 1.012], [ux * 1.012, y1, zc + (uz - zc) * 1.012], 0.3, 0.3);
    const j = (i + 1) % 8;
    const mx = (x + low[j]![0]) / 2; const mz = (z + low[j]![1]) / 2;
    const nx = (ux + high[j]![0]) / 2; const nz = (uz + high[j]![1]) / 2;
    if (i % 2 === 1) {
      // louvred intake on the canted faces
      const out = norm([mx, 0, mz - zc]);
      const c: V = add([(mx + nx) / 2, (y0 + y1) / 2 - 0.15, (mz + nz) / 2], mul(out, 0.1));
      y.panel('fit', COAT.dark, c, out, 1.7, 1.75);
      for (let k = -2; k <= 2; k++) {
        const across = norm(cross([0, 1, 0], out));
        const p = add(c, add([0, k * 0.34, 0], mul(out, 0.09)));
        y.bar('fit', COAT.grey, sub(p, mul(across, 0.8)), add(p, mul(across, 0.8)), 0.14, 0.1);
      }
    }
  });
  // trefoils: both flanks, and the forward face the pack runs in under
  const mid = (y0 + y1) / 2 + 0.15;
  const lean = 0.126;
  trefoil(y, [-5.18, mid, zc], norm([-1, lean, 0]), 1.2);
  trefoil(y, [5.18, mid, zc], norm([1, lean, 0]), 1.2);
  trefoil(y, [0, mid, zc - 5.33], norm([0, lean, -1]), 1.15);
  // the shield flange: deep, banded in hazard yellow and black, studded along its top
  const flange = octagon(5.34, 5.5, 2.16, zc);
  y.prism('shell', COAT.dark, flange, y1, y1 + 0.56);
  y.prism('fit', COAT.grey, octagon(5.42, 5.58, 2.19, zc), y1 + 0.52, y1 + 0.62);
  for (let i = 0; i < 8; i++) {
    const a = flange[i]!; const b = flange[(i + 1) % 8]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const stripes = Math.max(2, Math.round(len / (y.tier === 2 ? 0.62 : 1.3)));
    const out = norm([(a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2 - zc]);
    for (let k = 0; k < stripes; k += 2) {
      const t = (k + 0.5) / stripes;
      const c: V = add([a[0] + (b[0] - a[0]) * t, y1 + 0.27, a[1] + (b[1] - a[1]) * t], mul(out, 0.025));
      y.panel('fit', COAT.yellow, c, out, len / stripes, 0.3);
    }
    const studs = y.tier === 2 ? 4 : y.tier === 1 ? 2 : 0;
    for (let k = 0; k < studs; k++) {
      const t = (k + 0.5) / studs;
      y.cyl('trim', COAT.grey, (a[0] + (b[0] - a[0]) * t) * 0.945, y1 + 0.62, zc + (a[1] + (b[1] - a[1]) * t - zc) * 0.945, 0.17, 0.14, 0.2, 6, 'top');
    }
    // no icicles off the flange: against the casing's flat white faces they read as combs stuck to the wall (draws still taken)
    y.icicles([a[0] * 1.015, y1, zc + (a[1] - zc) * 1.015], [b[0] * 1.015, y1, zc + (b[1] - zc) * 1.015], 0.34, 0.7, 0.75, true);
  }
  // the removable lid: a heavy stepped plug of dark oxide-red plate with four bolted access hatches
  const y2 = y1 + 0.62;
  const step = octagon(4.62, 4.76, 1.92, zc);
  y.prism('shell', COAT.shield, step, y2, y2 + 0.42);
  y.prism('fit', COAT.dark, octagon(4.68, 4.82, 1.94, zc), y2 + 0.36, y2 + 0.44);
  const lid0 = octagon(4.2, 4.34, 1.76, zc);
  const lid1 = octagon(2.3, 2.4, 1.0, zc);
  const y2b = y2 + 0.42;
  const y3 = y2b + 0.92;
  facets(y, COAT.shield, lid0, y2b, lid1, y3);
  lid0.forEach(([x, z], i) => y.bar('fit', COAT.dark, [x, y2b + 0.08, z], [lid1[i]![0], y3 + 0.08, lid1[i]![1]], 0.36, 0.24));
  y.prism('shell', COAT.shield, lid1, y3 - 0.05, y3 + 0.03);
  for (const i of y.tier === 2 ? [1, 3, 5, 7] : []) {
    const j = (i + 1) % 8;
    const lo: V = [(lid0[i]![0] + lid0[j]![0]) / 2, y2b, (lid0[i]![1] + lid0[j]![1]) / 2];
    const hi: V = [(lid1[i]![0] + lid1[j]![0]) / 2, y3, (lid1[i]![1] + lid1[j]![1]) / 2];
    const out = norm([lo[0], 0, lo[2] - zc]);
    const run = Math.hypot(hi[0] - lo[0], hi[2] - lo[2]);
    const n = norm(add(mul(out, y3 - y2b), [0, run, 0]));
    const c = lerp3(lo, hi, 0.52);
    y.strut('fit', COAT.dark, add(c, mul(n, -0.04)), add(c, mul(n, 0.17)), 0.68, 0.66, y.seg(14, 8), 'top');
    y.strut('fit', COAT.shield, add(c, mul(n, 0.17)), add(c, mul(n, 0.25)), 0.5, 0.48, y.seg(14, 8), 'top');
    y.torus('trim', COAT.grey, add(c, mul(n, 0.34)), n, 0.2, 0.035, y.seg(12, 7), 4);
    y.strut('trim', COAT.grey, add(c, mul(n, 0.24)), add(c, mul(n, 0.34)), 0.05, 0.05, 5);
    if (y.tier === 2) for (let b = 0; b < 4; b++) {
      const t = (b / 4) * Math.PI * 2 + 0.4;
      const { r, u } = faceBasis(n);
      const p = add(c, add(mul(r, Math.cos(t) * 0.58), mul(u, Math.sin(t) * 0.58)));
      y.strut('trim', COAT.grey, add(p, mul(n, 0.15)), add(p, mul(n, 0.24)), 0.055, 0.05, 5, 'top');
    }
  }
  const seg = y.seg(18, 10);
  y.cyl('shell', COAT.dark, 0, y3, zc, 1.55, 1.46, 0.46, seg, 'top');
  y.cyl('fit', COAT.grey, 0, y3 + 0.46, zc, 0.95, 0.9, 0.18, seg, 'top');
  y.cyl('fit', COAT.dark, 0, y3 + 0.64, zc, 0.34, 0.3, 0.2, seg, 'top');
  // the two lifting beams across the plug, on their stools, with their shackle eyes
  for (const sx of [-1.72, 1.72]) {
    y.bar('shell', COAT.dark, [sx, y3 + 0.5, zc - 2.5], [sx, y3 + 0.5, zc + 2.5], 0.34, 0.4);
    for (const dz of [-1.5, 1.5]) y.box('fit', COAT.dark, sx, y3 + 0.18, zc + dz, 0.55, 0.45, 0.55);
    if (y.tier === 2) for (const dz of [-2.3, 2.3]) y.torus('fit', COAT.yellow, [sx, y3 + 0.86, zc + dz], [1, 0, 0], 0.2, 0.065, 12, 4);
  }
  y.bar('fit', COAT.dark, [-1.72, y3 + 0.74, zc], [1.72, y3 + 0.74, zc], 0.3, 0.2);
  // a steady amber warning lamp on the two forward corners of the flange
  for (const sx of [1, -1]) {
    y.lamp(GLOW.amber, [sx * 4.2, y1 + 0.98, zc - 4.32], 0.17);
    y.cyl('fit', COAT.dark, sx * 4.2, y1 + 0.58, zc - 4.32, 0.11, 0.11, 0.32, 6, 'none');
  }
  // coolant mains aft into the deckhouse, with their flanges, and the service main along each side of the plinth
  const front = plan.blocks[0]![0];
  for (const s of [-1, 1]) {
    const x = s * 2.15;
    const a: V = [x, d + 2.5, zc + 5.15];
    const b: V = [x, d + 2.5, front + 0.1];
    y.strut('shell', COAT.grey, a, b, 0.4, 0.4, y.seg(10, 6));
    for (const t of [0.06, 0.52, 0.94]) {
      const p = lerp3(a, b, t);
      y.cyl('fit', COAT.dark, p[0], p[1], p[2], 0.52, 0.52, 0.16, y.seg(10, 6), 'both', 0, HALF_PI);
    }
    y.bar('fit', COAT.dark, [x, d, zc + 6.7], [x, d + 2.2, zc + 6.7], 0.22, 0.22);
    y.strut('fit', COAT.yellow, [s * 6.5, d + 0.42, zc - 4], [s * 6.5, d + 0.42, front - 0.1], 0.13, 0.13, 6);
    y.strut('fit', COAT.yellow, [s * 6.5, d + 0.42, zc - 4], [s * 5.6, d + 0.42, zc - 4], 0.13, 0.13, 6);
  }
  y.rail(octagon(5.98, 6.13, 2.15, zc).map(([x, z]): V => [x, y0, z]), { height: 0.95, coat: COAT.yellow, closed: true });
}

/** The research ship's laboratory modules and radome, amidships. */
function laboratory(y: Yard, hull: Hull, plan: HousePlan): void {
  const zc = -0.022 * hull.L;
  const d = deck(hull, zc) - 0.12;
  y.box('shell', COAT.white, 0, d + 1.3, zc, 6.2, 2.6, 5.4);
  y.box('shell', COAT.red, 0, d + 2.68, zc, 6.45, 0.18, 5.65);
  for (const s of [-1, 1]) {
    for (let dz = -1.75; dz <= 1.8; dz += 1.17) y.window([s * 3.1, d + 1.5, zc + dz], [s, 0, 0], 0.62, 0.72, windowGlow(y));
  }
  for (const x of [-1.9, -0.65, 0.65, 1.9]) y.window([x, d + 1.5, zc - 2.7], [0, 0, -1], 0.68, 0.72, windowGlow(y));
  y.box('shell', COAT.orange, -0.9, d + 3.82, zc + 0.5, 3.4, 2.1, 3.0);
  y.box('shell', COAT.white, -0.9, d + 4.95, zc + 0.5, 3.6, 0.16, 3.2);
  for (const dz of [-0.6, 0.5]) y.window([-2.6, d + 3.9, zc + 0.5 + dz], [-1, 0, 0], 0.55, 0.65, GLOW.work);
  y.window([-0.9, d + 3.9, zc - 1.0], [0, 0, -1], 1.4, 0.65, GLOW.work);
  y.cyl('fit', COAT.grey, 1.75, d + 2.75, zc - 0.7, 0.55, 0.45, 0.55, 10, 'top');
  y.sphere('shell', COAT.white, 1.75, d + 4.45, zc - 0.7, 1.25, 1.35, 1.25, y.seg(16, 9), y.seg(10, 6));
  y.strut('fit', COAT.white, [-1.9, d + 5, zc + 1.5], [-1.95, d + 8.2, zc + 1.6], 0.05, 0.015, 3);
  y.rail([[-3.1, d + 2.77, zc - 2.7], [3.1, d + 2.77, zc - 2.7], [3.1, d + 2.77, zc + 2.7], [-3.1, d + 2.77, zc + 2.7]], { height: 0.9, closed: true });
  y.icicles([-3.2, d + 2.6, zc - 2.82], [3.2, d + 2.6, zc - 2.82], 0.3, 0.55, 0.75);
  y.strut('shell', COAT.grey, [1.6, d + 1.4, zc + 2.7], [1.6, d + 1.4, plan.blocks[0]![0] + 0.1], 0.28, 0.28, 8);
}

function windowGlow(y: Yard): Coat | null {
  const r = y.rnd();
  return r < 0.66 ? GLOW.cabin : r < 0.82 ? GLOW.work : null;
}

/** An enclosed lifeboat, centred at c, `long` along the ship. */
function lifeboat(y: Yard, c: V, long: number, wide: number): void {
  const ts = y.tier === 2 ? [-0.5, -0.47, -0.4, -0.28, -0.1, 0.1, 0.28, 0.4, 0.47, 0.5] : [-0.5, -0.4, -0.15, 0.15, 0.4, 0.5];
  const n = y.seg(14, 8);
  const tall = wide * 0.45;
  const ring = (t: number): V[] => {
    const f = Math.max(0.1, Math.pow(1 - Math.pow(Math.abs(2 * t), 3.2), 0.55));
    return Array.from({ length: n }, (_, i): V => {
      const a = -(i / n) * Math.PI * 2;
      const ca = Math.cos(a); const sa = Math.sin(a);
      // a boxy bilge and a humped canopy
      const px = Math.sign(ca) * Math.pow(Math.abs(ca), 0.72);
      const py = Math.sign(sa) * Math.pow(Math.abs(sa), 0.72);
      return [c[0] + px * (wide / 2) * f, c[1] + py * (sa > 0 ? tall * 1.08 : tall) * f, c[2] + t * long];
    });
  };
  y.sheet('shell', COAT.orange, ts.map(ring), true, true);
  for (const s of [-1, 1]) {
    const x = c[0] + s * (wide / 2 + 0.01);
    y.bar('fit', COAT.mark, [x, c[1], c[2] - long * 0.4], [x, c[1], c[2] + long * 0.4], 0.1, 0.16);
    y.bar('fit', COAT.dark, [x, c[1] - 0.16, c[2] - long * 0.38], [x, c[1] - 0.16, c[2] + long * 0.38], 0.12, 0.12);
    for (let dz = -0.27; dz <= 0.28; dz += y.tier === 2 ? 0.135 : 0.27) {
      y.panel('fit', COAT.glass, [c[0] + s * wide * 0.43, c[1] + tall * 0.55, c[2] + dz * long], norm([s, 0.62, 0]), 0.46, 0.3);
    }
  }
  y.box('fit', COAT.orange, c[0], c[1] + tall * 1.12, c[2] + long * 0.24, wide * 0.42, 0.36, long * 0.14);
  y.panel('fit', COAT.glass, [c[0], c[1] + tall * 1.16, c[2] + long * 0.17 - 0.02], [0, 0, -1], wide * 0.34, 0.2);
  y.icicles([c[0] + wide * 0.46, c[1] - 0.2, c[2] - long * 0.3], [c[0] + wide * 0.46, c[1] - 0.2, c[2] + long * 0.3], 0.4, 0.4, 0.55);
}

function boats(y: Yard, hull: Hull, plan: HousePlan, big: boolean): void {
  const L = hull.L;
  const d = hull.D + plan.level + 0.17;
  const wall = plan.blocks[1]![2];
  const wide = big ? 2.3 : 1.65;
  const x = big ? wall + 1.6 : wall + 1.18;
  const stations: Array<[number, number]> = big ? [[0.137 * L, 6.2], [0.226 * L, 7.6]] : [[0.205 * L, 5.0]];
  for (const s of [-1, 1]) {
    for (const [z, long] of stations) {
      const c: V = [s * x, d + wide * 0.45 + 0.55, z];
      lifeboat(y, c, long, wide);
      for (const e of [-0.34, 0.34]) {
        const dz = z + e * long;
        const foot: V = [s * (wall + 0.2), d, dz];
        const knee: V = [s * (wall + 0.42), c[1] + wide * 0.62, dz];
        const head: V = [s * (x + 0.2), c[1] + wide * 0.8, dz];
        y.strut('shell', COAT.white, foot, knee, 0.17, 0.15, 5);
        y.strut('shell', COAT.white, knee, head, 0.15, 0.1, 5, 'top');
        y.strut('fit', COAT.grey, [s * (wall + 0.2), d + 0.5, dz], lerp3(knee, head, 0.55), 0.06, 0.06, 4);
        y.wire(head, [s * x, c[1] + wide * 0.43, dz], 0.03);
        y.box('fit', COAT.dark, s * (x - 0.25), d + 0.28, dz, wide * 0.8, 0.55, 0.28);
      }
    }
    // life-raft canisters on the deck above
    const upper = hull.D + 2 * plan.level + 0.17;
    const ledge = plan.blocks[1]![2] - 0.12;
    const from = big ? 0.108 * L : 0.1 * L;
    for (let i = 0; i < (big ? 3 : 2); i++) {
      const z = from + i * 1.65;
      y.cyl('fit', COAT.mark, s * ledge, upper + 0.62, z, 0.36, 0.36, 1.15, y.seg(10, 6), 'both', 0, HALF_PI);
      y.box('fit', COAT.dark, s * ledge, upper + 0.2, z + 0.57, 0.5, 0.28, 0.9);
    }
  }
}

/** The helicopter deck on its columns over the quarterdeck. */
function helideck(y: Yard, hull: Hull, plan: HousePlan): void {
  const L = hull.L;
  const top = hull.D + plan.level + 0.78;
  const z0 = 0.322 * L;
  const z1 = 0.4945 * L;
  const w = hull.beam / 2 - 0.55;
  const edge: Outline = [[-w + 1.2, z0], [w - 1.2, z0], [w, z0 + 1.2], [w, z1 - 3.6], [w - 3.2, z1], [-w + 3.2, z1], [-w, z1 - 3.6], [-w, z0 + 1.2]];
  y.prism('shell', COAT.heli, edge, top - 0.2, top);
  y.prism('shell', COAT.dark, edge, top - 0.5, top - 0.2);
  y.prism('fit', COAT.red, edge.map(([x, z]): [number, number] => [x * 1.004, z]), top - 0.42, top - 0.32);
  // markings
  const zc = (z0 + z1) / 2 - 0.35;
  const up: V = [0, 1, 0];
  y.ring('fit', COAT.yellow, [0, top + 0.025, zc], up, 4.55, 5.0, y.seg(34, 16));
  for (const x of [-1.45, 1.45]) y.box('fit', COAT.mark, x, top + 0.025, zc, 0.68, 0.03, 4.8);
  y.box('fit', COAT.mark, 0, top + 0.027, zc, 2.3, 0.03, 0.68);
  for (let i = 0; i < edge.length; i++) {
    const a = edge[i]!; const b = edge[(i + 1) % edge.length]!;
    const inA: V = [a[0] * 0.955, top + 0.02, zc + (a[1] - zc) * 0.955];
    const inB: V = [b[0] * 0.955, top + 0.02, zc + (b[1] - zc) * 0.955];
    y.bar('fit', COAT.mark, inA, inB, 0.2, 0.025);
    // perimeter safety net: outriggers and two wires, canted out and down
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const out = norm([b[1] - a[1], 0, -(b[0] - a[0])]);
    const o: V = out[0] * a[0] + out[2] * (a[1] - zc) < 0 ? mul(out, -1) : out;
    const reach = (p: [number, number]): V => [p[0] + o[0] * 0.42, top - 0.16, p[1] + o[2] * 0.34];
    const steps = Math.max(1, Math.round(len / (y.tier === 2 ? 1.25 : 2.8)));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      y.strut('fit', COAT.grey, [p[0], top - 0.3, p[1]], reach(p), 0.05, 0.05, 3);
    }
    y.strut('shell', COAT.grey, reach(a), reach(b), 0.075, 0.075, 4);
    if (y.tier === 2) y.strut('fit', COAT.grey, lerp3([a[0], top - 0.25, a[1]], reach(a), 0.52), lerp3([b[0], top - 0.25, b[1]], reach(b), 0.52), 0.03, 0.03, 3);
    y.icicles([a[0], top - 0.5, a[1]], [b[0], top - 0.5, b[1]], 0.62, 0.62, 0.55);
    // steady pad lights round the rim
    for (const t of [0, 0.5]) {
      const x = a[0] + (b[0] - a[0]) * t; const z = a[1] + (b[1] - a[1]) * t;
      y.box('shell', GLOW.pad, x * 0.985, top + 0.09, zc + (z - zc) * 0.985, 0.22, 0.14, 0.22);
    }
  }
  // columns, braces and the beams under the plate
  const posts: Array<[number, number]> = [[5.5, 0.352 * L], [5.2, 0.418 * L], [3.5, 0.468 * L]];
  for (const s of [-1, 1]) {
    posts.forEach(([x, z], i) => {
      const d = deck(hull, z) - 0.2;
      y.strut('shell', COAT.white, [s * x, d, z], [s * x, top - 0.45, z], 0.26, 0.24, y.seg(8, 5));
      const next = posts[i + 1];
      if (next) y.strut('fit', COAT.grey, [s * x, d + 0.2, z], [s * next[0], top - 0.6, next[1]], 0.11, 0.11, 4);
      y.strut('fit', COAT.grey, [s * x, top - 1.8, z], [s * (w - 0.7), top - 0.5, z], 0.1, 0.1, 4);
    });
    y.bar('fit', COAT.dark, [s * 5.5, top - 0.64, z0 + 0.4], [s * 3.5, top - 0.64, z1 - 0.9], 0.3, 0.42);
    y.floodlight([s * (w - 1.1), top + 0.22, z0 + 0.4], [-s * 0.5, -0.2, 1], 0.42);
  }
  for (const z of [0.352 * L, 0.418 * L, 0.468 * L]) y.box('fit', COAT.dark, 0, top - 0.6, z, w * 1.86, 0.34, 0.26);
  // hangar door in the after wall of the deckhouse, ribbed, under its floods
  const wall = plan.blocks[0]![1];
  const d = deck(hull, wall) - 0.1;
  y.panel('fit', COAT.dark, [0, d + 1.32, wall + 0.05], [0, 0, 1], 6.4, 2.5);
  y.panel('fit', COAT.grey, [0, d + 1.27, wall + 0.08], [0, 0, 1], 5.9, 2.3);
  for (let h = 0.35; h < 2.4; h += y.tier === 2 ? 0.3 : 0.75) y.box('fit', COAT.dark, 0, d + h, wall + 0.12, 5.9, 0.05, 0.05);
  for (const s of [-1, 1]) y.floodlight([s * 4.3, d + 2.35, wall + 0.28], [0, -0.7, 1], 0.5);
  // the windsock
  y.strut('fit', COAT.white, [-w + 0.35, top - 0.2, z0 + 0.5], [-w + 0.35, top + 3.1, z0 + 0.5], 0.07, 0.05, 5);
  y.strut('fit', COAT.orange, [-w + 0.4, top + 2.95, z0 + 0.52], [-w + 0.95, top + 2.62, z0 + 1.9], 0.3, 0.08, 8);
  stair(y, [w - 2.6, hull.D + plan.level + 0.2, wall - 0.2], [w - 2.6, top, z0 + 0.1], 0.8);
}

function quarterdeck(y: Yard, hull: Hull, big: boolean): void {
  const L = hull.L;
  const zw = (big ? 0.385 : 0.355) * L;
  winch(y, 0, deck(hull, zw) - 0.12, zw, big ? 1.05 : 0.62, big ? 3.2 : 1.8, COAT.red);
  for (const z of [0.44 * L, 0.34 * L]) {
    for (const s of [-1, 1]) bollards(y, s * (hull.deckHalf(z) - 0.95), deck(hull, z) - 0.2, z);
  }
  // the towing hawser over the notch
  y.wire([0, deck(hull, zw) + (big ? 1.2 : 0.7), zw], [0, hull.sheer(0.49 * L) + 0.9, 0.488 * L], 0.07, 0.25);
  // transom floodlights and the stern light
  for (const s of [-1, 1]) y.floodlight([s * (big ? 3.6 : 2.2), hull.D - 0.75, hull.zAft(hull.D - 0.75) + 0.24], [0, -0.55, 1], big ? 0.55 : 0.4);
  y.lamp(GLOW.dim, [0, hull.sheer(0.495 * L) + 1.5, 0.49 * L], 0.16);
  if (big) {
    container(y, -4.6, deck(hull, 0.366 * L) - 0.16, 0.366 * L, 3.6, 0.04, COAT.orange);
    sheeted(y, 4.8, deck(hull, 0.354 * L) - 0.16, 0.354 * L, 1.7, 2.2, 1.2, 0.3, COAT.tarp);
    for (const dx of [0, 0.95, 1.9]) drum(y, 3.5 + dx * 0.9, deck(hull, 0.43 * L) - 0.14, 0.43 * L + (dx % 1.9) * 0.3, dx > 1 ? COAT.red : COAT.yellow);
    return;
  }
  // the research ship's A-frame over the stern, with its sheave and weight
  const za = 0.43 * L;
  const zb = 0.485 * L;
  const d = deck(hull, za) - 0.15;
  const top = d + 6.2;
  for (const s of [-1, 1]) {
    y.strut('shell', COAT.yellow, [s * 3.1, d, za], [s * 2.25, top, zb], 0.28, 0.22, 7);
    y.strut('fit', COAT.grey, [s * 2.9, d, za - 2.4], [s * 2.55, d + 3.9, (za + zb) / 2 + 0.4], 0.12, 0.12, 5);
    y.floodlight([s * 1.7, top - 0.38, zb - 0.1], [0, -1, -0.5], 0.34);
  }
  y.strut('shell', COAT.yellow, [-2.45, top, zb], [2.45, top, zb], 0.26, 0.26, 8, 'both');
  y.cyl('fit', COAT.grey, -0.18, top - 0.55, zb, 0.34, 0.34, 0.36, 10, 'both', 0, 0, -HALF_PI);
  y.wire([0, top - 0.55, zb], [0, d + 1.7, zb + 0.1], 0.035);
  y.sphere('fit', COAT.orange, 0, d + 1.45, zb + 0.1, 0.42, 0.55, 0.42, 10, 6);
  y.lamp(GLOW.amber, [0, top + 0.4, zb], 0.2);
  y.icicles([-2.3, top - 0.26, zb], [2.3, top - 0.26, zb], 0.28, 0.7, 0.8);
}

export function buildGear(y: Yard, hull: Hull, plan: HousePlan, big: boolean): void {
  forecastle(y, hull, big);
  workingDeck(y, hull, big);
  if (big) reactor(y, hull, plan); else laboratory(y, hull, plan);
  boats(y, hull, plan, big);
  if (big) helideck(y, hull, plan);
  quarterdeck(y, hull, big);
  // guard rails along the weather deck, from the end of the forecastle bulwark to the stern bulwark
  const L = hull.L;
  for (const side of [-1, 1]) {
    const path: V[] = [];
    for (let z = -0.232 * L; z <= 0.428 * L + 0.01; z += (0.66 * L) / 14) {
      path.push([side * (hull.deckHalf(z) - 0.12), hull.sheer(z) + 0.22, z]);
    }
    y.rail(path);
    // and capping rails on the forecastle bulwark
    const bow: V[] = [];
    for (const z of [-0.487, -0.468, -0.44, -0.4, -0.355, -0.31, -0.278]) {
      bow.push([side * Math.max(0.05, hull.deckHalf(z * L) - 0.12), hull.sheer(z * L) + hull.bulwark(z * L) + 0.08, z * L]);
    }
    if (y.tier === 2) y.rail(bow, { height: 0.42 });
  }
}
