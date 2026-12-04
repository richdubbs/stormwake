/**
 * THE LOCK CUT (route 1, 'timed' / level): a cut through the harbor mole on the main's right bank, closed by a stone lock gate that
 * opens 55 % of a 7 s cycle (the gate is the shared floodgate, dynamic/gates; this file builds the mole round it).
 *
 * WHAT YOU SEE. From the main: the harbor's stone mole runs on across the bank, cut by the lock; at the two jambs of the cut stand
 * lock lamp towers (a stone drum, an iron frame, an amber lantern house under a red cap), and in the cut the floodgate swings
 * open and shut: a boat that watches it twice knows when to go. In the cut: stone walls with bollards and railings on both sides,
 * the water edge a thin lit rim with an ice lantern every 12 m (open to the sky: no shell), and steady cyan lights over the water.
 *
 * CLUE: `frost:lock:lamps`, the pair of lock lamp towers at the mouth.
 */
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext } from '../../kit/types';
import { paintIndex } from '../materials';
import { gridFacing } from './exterior';
import { frostmawSecretMouths } from './omit';
import {
  Owned, RIM_H, addLights, buildEdges, cullAsRoom, kitSink, makeProp, mainFrame, roomMaterials, span, type Clearance, type RoomBuilder,
} from './kit';

/** The lamp towers: lantern height over the mole's deck, and the glow of the lantern house. */
export const LOCK_LAMPS = { height: 8.4, cap: { color: '#ffd9a0', intensity: 2.6 } } as const;
/** The mole: deck height over the water, deck width, how far under water its faces reach, m. */
export const MOLE = { deck: 4.4, width: 5.4, foot: -5 } as const;

/** Cross-section of the mole outward from a water edge: [metres out, height over the water]. */
const SECTION: ReadonlyArray<readonly [number, number]> = [
  [0.45, MOLE.foot], [0.5, MOLE.deck - 0.75], [0.12, MOLE.deck - 0.55], [0.18, MOLE.deck],
  [MOLE.width, MOLE.deck + 0.05], [MOLE.width + 0.35, MOLE.deck - 0.6], [MOLE.width + 1.9, MOLE.foot],
];

type At = (s: number, out: number) => { x: number; y: number; z: number; rx: number; rz: number };

/** Sweep a mole along `stations`; quads that enter any other channel's water are left out. */
function sweepMole(ctx: BuildContext, clear: Clearance, own: number, stations: number[], at: At, taper: number): void {
  if (stations.length < 2) return;
  const cols = SECTION.length;
  const pts = new Float32Array(stations.length * cols * 3);
  const wy = new Float32Array(stations.length * cols);
  stations.forEach((s, i) => {
    const ends = Math.min(1, Math.min(s - stations[0]!, stations[stations.length - 1]! - s) / Math.max(1, taper));
    SECTION.forEach(([o, h], c) => {
      const p = at(s, o);
      const k = (i * cols + c) * 3;
      pts[k] = p.x; pts[k + 1] = p.y + (h > 0 ? h * (0.55 + 0.45 * ends) : h); pts[k + 2] = p.z;
      wy[i * cols + c] = p.y;
    });
  });
  const blocked = (r: number, c: number): boolean => {
    for (const [i, j] of [[r, c], [r + 1, c], [r, c + 1], [r + 1, c + 1]] as const) {
      const k = (i * cols + j) * 3;
      if (clear.blockedByOthers(pts[k]!, Math.max(pts[k + 1]!, wy[i * cols + j]! + 0.4), pts[k + 2]!, 0.6, own, stations[i]!)) return true;
    }
    return false;
  };
  const mid = at(stations[stations.length >> 1]!, MOLE.width / 2);
  const b = ctx.kit.terrain('concrete', mid.x, mid.z);
  gridFacing(b, stations.length, cols, pts, (x, y, z) => {
    let best = 0; let bd = Infinity;
    for (let i = 0; i < stations.length; i++) { const p = at(stations[i]!, MOLE.width / 2); const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = i; } }
    const p = at(stations[best]!, MOLE.width / 2);
    return [x - p.x, y - (p.y + 1), z - p.z];
  }, wy, blocked);
  // the two end faces
  for (const i of [0, stations.length - 1]) {
    const face = new Float32Array(2 * cols * 3);
    const w2 = new Float32Array(2 * cols);
    for (let c = 0; c < cols; c++) {
      const k = (i * cols + c) * 3;
      face.set([pts[k]!, pts[k + 1]!, pts[k + 2]!], c * 3);
      face.set([pts[k]!, wy[i * cols + c]! + MOLE.foot, pts[k + 2]!], (cols + c) * 3);
      w2[c] = w2[cols + c] = wy[i * cols + c]!;
    }
    const a = at(stations[i]!, 1); const bb = at(stations[i === 0 ? 1 : i - 1]!, 1);
    gridFacing(b, 2, cols, face, () => [a.x - bb.x, 0, a.z - bb.z], w2, (_r, c) => blocked(i === 0 ? 0 : stations.length - 2, Math.min(c, cols - 2)));
  }
  // bollards and a pipe rail along the deck
  const steel = (x: number, z: number, key: 'rubber' | 'steel' | 'yellow'): GeoBuilder => {
    const g = ctx.kit.customTerrain(roomMaterials(ctx).paint, x, z, true, key);
    g.waterY = paintIndex(key);
    return g;
  };
  for (let i = 1; i + 1 < stations.length; i++) {
    const p = at(stations[i]!, 1.05);
    const y = p.y + MOLE.deck;
    if (clear.blockedByOthers(p.x, y, p.z, 0.8, own, stations[i]!)) continue;
    if (i % 2 === 0) {
      steel(p.x, p.z, 'rubber').cyl(xf(p.x, y - 0.1, p.z), 0.26, 0.2, 0.62, 7, 'none');
      steel(p.x, p.z, 'yellow').cyl(xf(p.x, y + 0.5, p.z), 0.34, 0.3, 0.2, 7, 'top');
      // a fender timber hung on the wet face
      const f = at(stations[i]!, 0.1);
      steel(f.x, f.z, 'rubber').boxAt(f.x, f.y + 1.6, f.z, 0.34, 4.2, 0.34);
    }
    const r = at(stations[i]!, MOLE.width - 0.5);
    const q = at(stations[i + 1]!, MOLE.width - 0.5);
    if (clear.blockedByOthers(r.x, r.y + MOLE.deck, r.z, 0.8, own, stations[i]!) || clear.blockedByOthers(q.x, q.y + MOLE.deck, q.z, 0.8, own, stations[i + 1]!)) continue;
    const g = steel(r.x, r.z, 'steel');
    g.cyl(xf(r.x, r.y + MOLE.deck - 0.1, r.z), 0.07, 0.06, 1.2, 4, 'none');
    const len = Math.hypot(q.x - r.x, q.z - r.z);
    g.boxAt((r.x + q.x) / 2, (r.y + q.y) / 2 + MOLE.deck + 1.02, (r.z + q.z) / 2, 0.08, 0.08, len, Math.atan2(q.x - r.x, q.z - r.z), -Math.atan2(q.y - r.y, len));
  }
}

/** One lamp tower standing on the mole's deck at (x, deck, z). */
function lampTower(stone: GeoBuilder, iron: GeoBuilder, roof: GeoBuilder, glow: GeoBuilder, x: number, y: number, z: number): void {
  stone.cyl(xf(x, y - 0.4, z), 1.75, 1.55, 1.5, 8, 'top');
  stone.cyl(xf(x, y + 1.05, z), 1.2, 1.1, 0.45, 8, 'top');
  const H = LOCK_LAMPS.height;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const x0 = x + Math.cos(a) * 0.95; const z0 = z + Math.sin(a) * 0.95;
    const x1 = x + Math.cos(a) * 0.55; const z1 = z + Math.sin(a) * 0.55;
    const len = Math.hypot(x1 - x0, H - 1.5, z1 - z0);
    iron.boxAt((x0 + x1) / 2, y + 1.5 + (H - 1.5) / 2, (z0 + z1) / 2, 0.16, len, 0.16, -a, 0, Math.asin(0.4 / len));
  }
  for (const h of [2.9, 4.5, 6.1]) {
    const r = 0.95 - 0.4 * ((h - 1.5) / (H - 1.5));
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      iron.boxAt(x + Math.cos(a) * r * 0.72, y + h, z + Math.sin(a) * r * 0.72, 0.1, 0.1, r * 1.45, -a);
    }
  }
  iron.cyl(xf(x, y + H, z), 1.35, 1.35, 0.24, 8, 'both');
  glow.cyl(xf(x, y + H + 0.24, z), 0.72, 0.72, 1.35, 6, 'none');
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    iron.boxAt(x + Math.cos(a) * 0.76, y + H + 0.9, z + Math.sin(a) * 0.76, 0.11, 1.4, 0.11);
  }
  roof.cyl(xf(x, y + H + 1.58, z), 1.25, 0.1, 0.95, 8, 'bottom');
  iron.cyl(xf(x, y + H + 2.45, z), 0.09, 0.03, 0.9, 5, 'top');
}

export const buildLockCut: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  // outside the cut the lit rim is only a low thread beside the harbour lane
  buildEdges(ctx, shared.clear, room, kitSink(ctx, mid.x, mid.z), { rimAt: (s) => (s > room.mouthS - 14 && s < room.mouthS + 70 ? RIM_H : [0.3, 0.4]) });
  addLights(ctx, room, 3, { color: '#bff0ff', intensity: 1300, distance: 80 });

  // the mole along the main's right bank across the doorway window, cut where the lock channel passes through it
  const mouth = frostmawSecretMouths().find((m) => m.key === room.key)!;
  const mainAt: At = (s, out) => {
    const f0 = mainFrame(ctx, s, 0);
    const f = mainFrame(ctx, s, mouth.side * (f0.halfWidth + out));
    return { x: f.x, y: f0.cy, z: f.z, rx: f.rx * mouth.side, rz: f.rz * mouth.side };
  };
  const along = span(mouth.s0 - 8, mouth.s1 + 10, 3.2);
  sweepMole(ctx, shared.clear, 0, along, mainAt, 9);
  // the walls of the cut itself, past the doorway
  const cut = span(Math.max(8, room.mouthS - 12), Math.min(room.length - 20, room.mouthS + 62), 4.5);
  for (const sd of [-1, 1] as const) {
    const at: At = (s, out) => {
      const f0 = ctx.frame(room.branch, s, 0, 0, {} as never);
      const f = ctx.frame(room.branch, s, sd * (f0.halfWidth + out), 0, {} as never);
      return { x: f.x, y: f0.cy, z: f.z, rx: f.rx * sd, rz: f.rz * sd };
    };
    sweepMole(ctx, shared.clear, room.branch, cut, at, 12);
  }

  // the arm: a breakwater from the gate's outer pier across to the harbour shore, so the gate stands in a mole
  const gate = ctx.layout.gates.find((g) => g.branch === room.branch);
  if (gate) {
    const half = gate.width / 2 + 1.3;
    const reach: number[] = [];
    for (let u = half; u < half + 42; u += 3.4) {
      reach.push(u);
      const f = ctx.frame(room.branch, gate.s, room.side * u, 0, {} as never);
      if (u > half + 8 && ctx.ground.heightAt(f.x, f.z) > f.cy + 3.2) break;
    }
    const arm: At = (u, out) => {
      const f = ctx.frame(room.branch, gate.s + out - MOLE.width / 2 - 0.4, room.side * u, 0, {} as never);
      return { x: f.x, y: f.cy, z: f.z, rx: f.tx, rz: f.tz };
    };
    sweepMole(ctx, shared.clear, room.branch, reach, arm, 3);
  }

  // the two lamp towers at the jambs of the cut: the first and the last place of the window where the mole's deck is not water
  const inCut = along.filter((s) => { const p = mainAt(s, 2.8); return shared.clear.blockedByOthers(p.x, p.y + 1, p.z, 2.4, 0, s); });
  const jambs = inCut.length > 0 ? [inCut[0]! - 3.6, inCut[inCut.length - 1]! + 3.6] : [room.entryMainS - 12, room.entryMainS + 40];
  const stone = new GeoBuilder();
  const iron = new GeoBuilder();
  const roof = new GeoBuilder();
  const glow = new GeoBuilder();
  iron.waterY = paintIndex('steel');
  roof.waterY = paintIndex('red');
  jambs.forEach((from, i) => {
    // a tower steps along the mole, away from the cut, until its whole foot stands clear of the lock's water
    const step = i === 0 ? -1.2 : 1.2;
    let s = from;
    for (let k = 0; k < 8; k++) {
      const q = mainAt(s, 2.9);
      if (!shared.clear.blockedColumn(q.x, q.z, q.y + MOLE.deck - 0.5, q.y + MOLE.deck + 11, 2.1, 0, s)) break;
      s += step;
    }
    const p = mainAt(s, 2.9);
    stone.waterY = p.y;
    lampTower(stone, iron, roof, glow, p.x, p.y + MOLE.deck, p.z);
    ctx.lights.add({ x: p.x - p.rx * 1.6, y: p.y + MOLE.deck + LOCK_LAMPS.height + 0.9, z: p.z - p.rz * 1.6, color: '#ffd9a0', intensity: 1100, distance: 70 });
  });
  const lamps = makeProp('frost:lock:lamps', [
    { builder: stone, material: ctx.kit.terrainMaterial('concrete'), terrain: true },
    { builder: iron, material: roomMaterials(ctx).paint, terrain: true },
    { builder: roof, material: roomMaterials(ctx).paint, terrain: true },
    { builder: glow, material: ctx.materials.emissive(LOCK_LAMPS.cap.color, LOCK_LAMPS.cap.intensity) },
  ]);
  own.group(lamps, ctx.root);
  cullAsRoom(ctx, own);
};
