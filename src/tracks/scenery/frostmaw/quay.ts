/**
 * The working harbour ashore (used by ./harbor): the quay face itself (stone coping, timber fenders, tyres, bollards, ladders,
 * drifted snow, lamp posts), the apron behind it (crane rails, pipe runs, stacked gear) and what stands further back: gabled
 * research huts with lit windows, long ribbed sheds, banded fuel tanks, corrugated containers, lattice portal cranes whose legs
 * reach the ground under them, grated steam outlets, and the lights of the station further inland. Everything stands on the
 * terrain it measures (the lowest ground under its footprint) and keeps out of every channel.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import { FROST_ROUTE_BRANCH } from '../../layouts/frostmaw/routes';
import { LFrame } from '../dynamic/propGeo';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types';
import type { BuildContext } from '../kit/types';
import { girder, lite, mast, member, type At } from './gameplay/truss';
import { PAL, Owned, TAU, groundY, mainFrame, paintAt, shared, slowPulse, worldMesh } from './kit';
import { lantern } from './lantern';
import type { PaintKey } from './materials';
import { lamp } from './props';
import { gridFacing } from './secrets/exterior';
import { sharedOf } from './secrets/kit';
import { boulder } from './shapes';
import { inDoorway } from './markers';
import { QUAY_H, SHIP_BERTH } from './terrainStyle';

/** True beside the docked ship: the quay line gives way to her berth there. */
const berth = (s: number, side: 1 | -1, pad = 0): boolean => side === SHIP_BERTH.side && s > SHIP_BERTH.s0 - pad && s < SHIP_BERTH.s1 + pad;

/** The coping's top over the centre-line water at s (the terrain's quay crest on the same side). */
function copingY(ctx: BuildContext, s: number, side: 1 | -1): { y: number; cy: number } {
  const c = mainFrame(ctx, s, 0, 0);
  const e = mainFrame(ctx, s, side * c.halfWidth, 0);
  return { y: c.cy + Math.max(QUAY_H, Math.max(0, e.y - c.cy) + 2.4), cy: e.y };
}

function quayFace(ctx: BuildContext, rnd: () => number, a: number, b: number, side: 1 | -1): void {
  const q = createTrackSample();
  const clear = sharedOf(ctx).clear;
  const cut = (s: number): boolean => {
    const c = mainFrame(ctx, s, 0, 0);
    return [-0.35, 0.6, 1.4, 3.2].some((o) => {
      const f = mainFrame(ctx, s, side * (c.halfWidth + o), 0);
      return clear.blockedColumn(f.x, f.z, f.y - 0.6, f.y + 7, 1.4, 0, s);
    });
  };
  const open = (s: number): boolean => !inDoorway(s, side, 3) && !berth(s, side, 2) && !cut(s);
  // the stone coping, in runs
  let line: number[] = [];
  const flush = (): void => {
    const rows = line.length / 12;
    if (rows >= 2) {
      const g = ctx.kit.terrain('concrete', line[0]!, line[2]!);
      g.waterY = -1000;
      gridFacing(g, rows, 4, new Float32Array(line), () => [0, 1, 0], new Float32Array(rows * 4).fill(-1000));
    }
    line = [];
  };
  for (let s = a; s <= b; s += 5) {
    if (!open(s)) { flush(); continue; }
    ctx.spline.sampleAt(0, s, 0, q);
    const top = copingY(ctx, s, side).y;
    for (const [o, h] of [[-0.34, -0.42], [-0.36, 0.3], [0.95, 0.42], [1.3, -0.05]] as const) {
      const u = side * (q.halfWidth + o);
      line.push(q.cx + q.rx * u, top + h, q.cz + q.rz * u);
    }
  }
  flush();
  let i = 0;
  const low = lite(ctx.quality);
  for (let s = a + 2; s <= b - 2; s += low ? 12.4 : 6.2, i++) {
    if (!open(s)) continue;
    const { y: top, cy } = copingY(ctx, s, side);
    const c = mainFrame(ctx, s, 0, 0);
    const f = mainFrame(ctx, s, side * (c.halfWidth - 0.14), 0);
    const timber = paintAt(ctx, 'timber', f.x, f.z);
    timber.boxAt(f.x, (top + cy - 1.2) / 2, f.z, 0.34, top - cy + 1.4, 0.46, f.yaw);
    if (i % 2 === 0) paintAt(ctx, 'rubber', f.x, f.z).boxAt(f.x, top - 0.55, f.z, 0.2, 0.24, low ? 11.6 : 5.9, f.yaw);
    if (i % 5 === 2 && !low) {
      // a worn tyre slung as a fender
      const t = mainFrame(ctx, s + 2.6, side * (c.halfWidth - 0.5), 0);
      paintAt(ctx, 'rubber', t.x, t.z).torus(new THREE.Matrix4().compose(new THREE.Vector3(t.x, cy + 1.05, t.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, t.yaw, Math.PI / 2, 'YXZ')), new THREE.Vector3(1, 1, 1)), 0.72, 0.26, 9, 4);
      member(paintAt(ctx, 'steel', t.x, t.z), t.x, cy + 1.75, t.z, f.x, top, f.z, 0.07);
    }
    if (i % 3 === 1) {
      const p = mainFrame(ctx, s + 1.5, side * (c.halfWidth + 0.38), 0);
      paintAt(ctx, 'rubber', p.x, p.z).cylAt(p.x, top + 0.25, p.z, 0.3, 0.22, 0.52, 7, 'none');
      paintAt(ctx, 'yellow', p.x, p.z).cylAt(p.x, top + 0.76, p.z, 0.4, 0.34, 0.2, 7, 'top');
    }
    if (i % 6 === 4 && !low) {
      const l = mainFrame(ctx, s + 3, side * (c.halfWidth - 0.42), 0);
      const steel = paintAt(ctx, 'yellow', l.x, l.z);
      for (const o of [-0.36, 0.36]) steel.boxAt(l.x + l.tx * o, (top + 0.9 + cy - 0.6) / 2, l.z + l.tz * o, 0.09, top - cy + 1.5, 0.09, l.yaw);
      for (let h = cy + 0.2; h < top; h += 0.52) steel.boxAt(l.x, h, l.z, 0.07, 0.07, 0.75, l.yaw);
    }
    if (i % 5 === 0 && !low) {
      const d = mainFrame(ctx, s + rnd() * 4, side * (c.halfWidth + 2.2 + rnd() * 2.4), 0);
      boulder(ctx.kit.custom(shared(ctx).paint('snow'), d.x, d.z, false), new THREE.Matrix4().compose(
        new THREE.Vector3(d.x, groundY(ctx, d.x, d.z, top) - 0.05, d.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, d.yaw, 0)), new THREE.Vector3(1.2 + rnd(), 0.35 + rnd() * 0.3, 2 + rnd() * 2),
      ), s * 0.31, 0.3);
    }
    if (i % (low ? 4 : 8) === (low ? 3 : 6)) {
      // a lamp post on the apron with a warm lantern: the harbor's light on the water
      const p = mainFrame(ctx, s, side * (c.halfWidth + 3.1), 0);
      const base = groundY(ctx, p.x, p.z, top);
      const steel = paintAt(ctx, 'steel', p.x, p.z);
      steel.cylAt(p.x, base - 0.4, p.z, 0.19, 0.12, 6.9, 6, 'none');
      const head = mainFrame(ctx, s, side * (c.halfWidth + 1.7), 0);
      member(steel, p.x, base + 6.4, p.z, head.x, base + 6.5, head.z, 0.13);
      lantern({ frame: paintAt(ctx, 'steel', head.x, head.z), glow: ctx.kit.emissive(PAL.work, 3.1, head.x, head.z), lite: low }, head.x, base + 5.9, head.z, 0.34, head.yaw);
      ctx.lights.add({ x: head.x, y: base + 5.7, z: head.z, color: PAL.work, intensity: 340, distance: 40, pulse: slowPulse(0.05, s), volumetric: 0.35 });
    }
  }
}

interface Site { x: number; y: number; z: number; yaw: number }

/** The lowest and highest ground under a w x d footprint, or null where it is wet, too steep or inside a channel. */
function seat(ctx: BuildContext, s: number, side: 1 | -1, d: number, wx: number, lz: number): (Site & { hi: number }) | null {
  const c = mainFrame(ctx, s, 0, 0);
  const f = mainFrame(ctx, s, side * (c.halfWidth + d), 0);
  const F = new LFrame(f.x, 0, f.z, f.yaw);
  const p = new THREE.Vector3();
  let lo = Infinity; let hi = -Infinity;
  for (const [a, b] of [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    F.point((a * wx) / 2, 0, (b * lz) / 2, p);
    const g = ctx.ground.heightAt(p.x, p.z);
    if (g < c.cy + 1.2) return null;
    if (sharedOf(ctx).clear.blockedByOthers(p.x, g + 1, p.z, 2.5, -1, s)) return null;
    lo = Math.min(lo, g); hi = Math.max(hi, g);
  }
  if (hi - lo > 4.5) return null;
  return { x: f.x, y: lo, hi, z: f.z, yaw: f.yaw };
}

/** Stand a building: a stone footing from the lowest ground to the highest, and the floor on top of it. */
function footing(ctx: BuildContext, s: Site & { hi: number }, wx: number, lz: number): number {
  const floor = s.hi + 0.25;
  const g = ctx.kit.terrain('concrete', s.x, s.z);
  g.waterY = -1000;
  g.boxAt(s.x, (floor + s.y - 0.8) / 2, s.z, wx + 0.5, floor - s.y + 0.8, lz + 0.5, s.yaw);
  return floor;
}

const gable = (w: number, rise: number, over: number): number[] => [-w / 2 - over, 0, w / 2 + over, 0, 0, rise + over * 0.4];

/** A gabled building: walls, a snow-laden roof, a door with steps and framed lit windows on the face toward the water. */
function house(ctx: BuildContext, rnd: () => number, s: Site & { hi: number }, wx: number, lz: number, h: number, toward: number, wall: PaintKey): void {
  const y = footing(ctx, s, wx, lz);
  const F = new LFrame(s.x, y, s.z, s.yaw);
  paintAt(ctx, wall, s.x, s.z).box(F.m(0, h / 2, 0, wx, h, lz));
  paintAt(ctx, 'grey', s.x, s.z).prism(F.m(0, h, 0), gable(wx, wx * 0.3, 0.45), lz + 0.9);
  const trim = paintAt(ctx, 'white', s.x, s.z);
  for (const z of [-lz / 2, lz / 2]) trim.box(F.m(0, h + 0.03, z, wx + 0.12, 0.16, 0.16));
  const face = toward * (wx / 2 + 0.05);
  const win = ctx.kit.emissive(PAL.window, 2.6, s.x, s.z);
  const n = Math.max(2, Math.floor((lz - 2.4) / 2.4));
  for (let i = 0; i < n; i++) {
    const z = -lz / 2 + 1.2 + ((i + 0.5) / n) * (lz - 3.4);
    const rows = h > 5 ? 2 : 1;
    for (let r = 0; r < rows; r++) {
      const wy = 1.75 + r * 2.5;
      win.box(F.m(face, wy, z, 0.08, 0.86, 0.96));
      paintAt(ctx, 'white', s.x, s.z).box(F.m(face, wy - 0.52, z, 0.2, 0.12, 1.2));
      paintAt(ctx, 'rubber', s.x, s.z).box(F.m(face + toward * 0.03, wy, z, 0.07, 0.9, 0.07));
    }
  }
  // door and steps
  paintAt(ctx, 'rubber', s.x, s.z).box(F.m(face, 1.1, lz / 2 - 1.05, 0.14, 2.2, 1.15));
  const step = paintAt(ctx, 'timber', s.x, s.z);
  for (let k = 0; k < 3; k++) step.box(F.m(face + toward * (0.35 + k * 0.36), -0.12 - k * 0.24, lz / 2 - 1.05, 0.4, 0.2, 1.7));
  // chimney, a mast with an amber lamp
  paintAt(ctx, 'steel', s.x, s.z).cyl(F.m(-toward * wx * 0.18, h + 0.4, lz * 0.22), 0.26, 0.24, wx * 0.3 + 0.9, 6, 'top');
  paintAt(ctx, 'steel', s.x, s.z).cyl(F.m(toward * wx * 0.12, h, -lz * 0.34), 0.07, 0.03, wx * 0.3 + 4.4, 4, 'none');
  const tip = F.point(toward * wx * 0.12, h + wx * 0.3 + 4.5, -lz * 0.34, new THREE.Vector3());
  ctx.kit.emissive(PAL.blazeHot, 3.2, s.x, s.z).sphereAt(tip.x, tip.y, tip.z, 0.18, 0.18, 0.18, 4, 3);
  const c = F.point(toward * (wx / 2 + 2.4), h * 0.6, 0, new THREE.Vector3());
  lamp(ctx, c.x, c.y, c.z, PAL.window, 150, 30, rnd, { volumetric: 0.15 });
}

function tankFarm(ctx: BuildContext, rnd: () => number, s: Site & { hi: number }, n: number): void {
  const y = footing(ctx, s, 11, n * 11.2);
  const F = new LFrame(s.x, y, s.z, s.yaw);
  const seg = Math.max(9, Math.round(14 * ctx.q.detail));
  for (let i = 0; i < n; i++) {
    const r = 3.9 + rnd() * 1.1; const h = 6.5 + rnd() * 3;
    const lz = (i - (n - 1) / 2) * 11.2;
    const body = paintAt(ctx, i % 2 ? 'grey' : 'white', s.x, s.z);
    body.cyl(F.m(0, 0, lz), r, r, h, seg, 'none');
    body.sphere(F.m(0, h, lz, r, 1.5, r), seg, 3, 0, Math.PI / 2);
    const band = paintAt(ctx, 'red', s.x, s.z);
    for (const k of [0.28, 0.66]) band.cyl(F.m(0, h * k, lz), r + 0.07, r + 0.07, 0.3, seg, 'none');
    const steel = paintAt(ctx, 'steel', s.x, s.z);
    for (const o of [-0.34, 0.34]) steel.box(F.m(-r - 0.22, (h + 0.8) / 2, lz + o, 0.09, h + 0.8, 0.09));
    for (let k = 0.5; k < h; k += 0.7) steel.box(F.m(-r - 0.22, k, lz, 0.07, 0.07, 0.7));
    if (i > 0) steel.cyl(F.m(r * 0.4, 1.1, lz - 11.2, 1, 1, 1, 0, Math.PI / 2), 0.26, 0.26, 11.2, 6, 'none');
  }
  const p = F.point(0, 10.8, 0, new THREE.Vector3());
  lantern({ frame: paintAt(ctx, 'steel', p.x, p.z), glow: ctx.kit.emissive(PAL.blazeHot, 3.4, p.x, p.z) }, p.x, p.y, p.z, 0.3);
}

function containers(ctx: BuildContext, rnd: () => number, s: Site & { hi: number }): void {
  const y = footing(ctx, s, 8.4, 13.6);
  const F = new LFrame(s.x, y, s.z, s.yaw);
  const keys = ['boxRed', 'boxBlue', 'boxGreen', 'boxGrey'] as const;
  for (let i = 0; i < 3; i++) {
    const stack = 1 + Math.floor(rnd() * 2.4);
    for (let k = 0; k < stack; k++) {
      const x = (i - 1) * 2.75 + (k > 0 ? (rnd() - 0.5) * 0.35 : 0);
      const z = (rnd() - 0.5) * (k > 0 ? 1.6 : 0.4);
      const key = keys[Math.floor(rnd() * keys.length)]!;
      paintAt(ctx, key, s.x, s.z).box(F.m(x, 1.3 + k * 2.62, z, 2.5, 2.56, 12));
      const frame = paintAt(ctx, 'rubber', s.x, s.z);
      for (const end of lite(ctx.quality) ? [] : [-6.03, 6.03]) {
        for (const o of [-1.2, 0, 1.2]) frame.box(F.m(x + o, 1.3 + k * 2.62, z + end, 0.09, 2.5, 0.07));
        frame.box(F.m(x, 2.55 + k * 2.62, z + end, 2.52, 0.11, 0.09));
      }
    }
  }
}

/** A portal crane on rails: four lattice legs down to the ground under each, a deck, a cab, a lattice jib, cables and a hook. */
function crane(ctx: BuildContext, rnd: () => number, s: number, side: 1 | -1): void {
  const site = seat(ctx, s, side, 9, 7, 11);
  if (!site) return;
  const F = new LFrame(site.x, 0, site.z, site.yaw);
  const toward = -side;
  const deck = site.hi + 13.5;
  const at: At = (u, h, a) => F.point(u, h, a, new THREE.Vector3());
  const yellow = (): GeoBuilder => paintAt(ctx, 'yellow', site.x, site.z);
  const steel = (): GeoBuilder => paintAt(ctx, 'steel', site.x, site.z);
  for (const u of [-3.4, 3.4]) {
    for (const a of [-4.6, 4.6]) {
      const foot = F.point(u, 0, a, new THREE.Vector3());
      const g = groundY(ctx, foot.x, foot.z, site.y);
      const pad = ctx.kit.terrain('concrete', foot.x, foot.z);
      pad.waterY = -1000;
      pad.boxAt(foot.x, g + 0.05, foot.z, 2.1, 0.9, 2.1, site.yaw);
      steel().box(F.m(u, g + 0.82, a, 1.0, 0.75, 2.6));
      mast(yellow(), steel(), at, u, a, g + 1.1, deck, 0.62, 0.48, lite(ctx.quality) ? 2 : 5);
    }
    girder(yellow(), steel(), (uu, h, a) => F.point(u + a, h, uu, new THREE.Vector3()), -4.6, 4.6, deck - 0.2, 1.2, 0.9, lite(ctx.quality) ? 2 : 5);
  }
  yellow().box(F.m(0, deck + 1.35, 0, 8.2, 0.5, 10.4));
  // machine house and the driver's cab with its windows toward the water
  paintAt(ctx, 'red', site.x, site.z).box(F.m(-toward * 1.5, deck + 3.1, 0, 4.2, 3, 5.2));
  paintAt(ctx, 'white', site.x, site.z).box(F.m(toward * 2.5, deck + 2.7, 3.2, 2.2, 2.2, 2.4));
  ctx.kit.emissive(PAL.window, 2.4, site.x, site.z).box(F.m(toward * 3.64, deck + 2.9, 3.2, 0.08, 1.0, 2.0));
  // the jib: a lattice girder out over the water, stayed from an A-frame
  const reach = 21;
  const jib: At = (u, h, a) => F.point(toward * u, h, a, new THREE.Vector3());
  girder(yellow(), steel(), jib, 0, reach, deck + 4.9, 1.5, 1.6, lite(ctx.quality) ? 5 : 11);
  const apex = F.point(-toward * 2.2, deck + 11, 0, new THREE.Vector3());
  for (const a of [-1.4, 1.4]) {
    const p = F.point(-toward * 3.4, deck + 4.4, a, new THREE.Vector3());
    member(steel(), p.x, p.y, p.z, apex.x, apex.y, apex.z, 0.24);
    const q = F.point(toward * (reach - 3), deck + 6.4, a * 0.6, new THREE.Vector3());
    member(steel(), apex.x, apex.y, apex.z, q.x, q.y, q.z, 0.12);
  }
  const trolley = F.point(toward * (reach - 4), deck + 4.6, 0, new THREE.Vector3());
  const hang = 7.5 + rnd() * 3;
  steel().box(F.m(toward * (reach - 4), deck + 4.55, 0, 1.4, 0.6, 1.9));
  for (const a of [-0.42, 0.42]) {
    const p = F.point(toward * (reach - 4), deck + 4.3, a, new THREE.Vector3());
    member(paintAt(ctx, 'grey', site.x, site.z), p.x, p.y, p.z, p.x, trolley.y - hang, p.z, 0.13);
  }
  paintAt(ctx, 'orange', site.x, site.z).box(F.m(toward * (reach - 4), deck + 4.6 - hang - 0.45, 0, 0.9, 0.95, 1.4));
  paintAt(ctx, 'steel', site.x, site.z).torus(F.m(toward * (reach - 4), deck + 4.6 - hang - 1.35, 0, 1, 1, 1, 0, Math.PI / 2), 0.42, 0.14, 10, 4, Math.PI * 1.5);
  // obstruction lamps and a work flood onto the quay
  const tip = F.point(toward * (reach + 0.3), deck + 6.9, 0, new THREE.Vector3());
  for (const p of [tip, apex]) {
    lantern({ frame: steel(), glow: ctx.kit.emissive(PAL.blazeHot, 3.6, p.x, p.z) }, p.x, p.y + 0.4, p.z, 0.38);
    lamp(ctx, p.x, p.y + 0.4, p.z, PAL.blaze, 300, 50, rnd, { volumetric: 0.2 });
  }
  const work = F.point(toward * 4.4, deck + 0.9, -3, new THREE.Vector3());
  const ground = F.point(toward * 7, site.y, -2, new THREE.Vector3());
  ctx.kit.emissive(PAL.work, 3.2, site.x, site.z).boxAt(work.x, work.y, work.z, 1.1, 0.45, 1.1, site.yaw);
  lamp(ctx, work.x, work.y - 0.3, work.z, PAL.work, 780, 70, rnd, { spot: aimSpot(work.x, work.y, work.z, ground.x, ground.y, ground.z, 0.55, 0.5), volumetric: 0.55 });
}

/** A grated outlet on the apron breathing steam: two soft puffs, the upper one wider and thinner. Static, so they merge. */
function vent(ctx: BuildContext, owned: Owned, s: number, side: 1 | -1, d: number): void {
  const site = seat(ctx, s, side, d, 2.6, 2.6);
  if (!site) return;
  const F = new LFrame(site.x, site.hi, site.z, site.yaw);
  const g = ctx.kit.terrain('concrete', site.x, site.z);
  g.waterY = -1000;
  g.box(F.m(0, 0.2, 0, 2.5, 0.9, 2.5));
  const steel = paintAt(ctx, 'rubber', site.x, site.z);
  for (let k = -0.9; k <= 0.9; k += 0.36) steel.box(F.m(k, 0.72, 0, 0.16, 0.14, 2.2));
  paintAt(ctx, 'steel', site.x, site.z).cyl(F.m(1.5, -0.4, 0.8), 0.28, 0.28, 2.4, 7, 'top');
  const puffs: ReadonlyArray<readonly [number, number, number, number]> = [[1.1, 1.5, 3.4, 0.3], [3.2, 2.7, 5.5, 0.16]];
  for (const [h, radius, height, density] of puffs) {
    const mesh = ctx.fx.mist({ radius, height, density, tint: PAL.steam, nearFade: 9 });
    mesh.position.set(site.x + h * 0.25, site.hi + h, site.z);
    worldMesh(ctx, owned, mesh, 'frostmaw:steam', { cull: 330 });
  }
}

/** The station's power line: weathered poles with a crossarm wandering along behind the buildings, two wires sagging between them. */
function poleLine(ctx: BuildContext, rnd: () => number, [a, b]: readonly [number, number], side: 1 | -1): void {
  let prev: THREE.Vector3 | null = null;
  for (let s = a + rnd() * 12; s < b; s += 25 + rnd() * 9) {
    const site = seat(ctx, s, side, 33 + rnd() * 7, 1.2, 1.2);
    if (!site) { prev = null; continue; }
    const timber = paintAt(ctx, 'timber', site.x, site.z);
    timber.cylAt(site.x, site.y - 0.5, site.z, 0.22, 0.15, 9.4, 5, 'none');
    timber.boxAt(site.x, site.y + 8.4, site.z, 2.4, 0.16, 0.16, site.yaw);
    const top = new THREE.Vector3(site.x, site.y + 8.5, site.z);
    if (prev && prev.distanceTo(top) < 48) {
      const wire = paintAt(ctx, 'rubber', site.x, site.z);
      const mx = (prev.x + top.x) / 2; const mz = (prev.z + top.z) / 2; const my = (prev.y + top.y) / 2 - 0.9;
      member(wire, prev.x, prev.y, prev.z, mx, my, mz, 0.07);
      member(wire, mx, my, mz, top.x, top.y, top.z, 0.07);
    }
    prev = top;
  }
}

/**
 * True on the high clifftop that hangs out over the Ice-Bridge Vault's way out: the shelf of land is not seen from beneath, so
 * whatever lay on it floated in the sky over the bay.
 */
function overVaultWayOut(ctx: BuildContext, x: number, y: number, z: number): boolean {
  const q = createTrackSample();
  const b = FROST_ROUTE_BRANCH.vault;
  const length = ctx.spline.length(b);
  for (let s = length - 200; s <= length; s += 8) {
    ctx.spline.sampleAt(b, s, 0, q);
    if (y > q.cy + 25 && (q.cx - x) ** 2 + (q.cz - z) ** 2 < 70 * 70) return true;
  }
  return false;
}

/**
 * What breaks up the snow behind the shore and above the falls: knots of dark rock with snow lying on them, and long wind drifts
 * banked across the field. Kept well back from every channel and seated in the ground.
 */
export function buildOutcrops(ctx: BuildContext, ranges: ReadonlyArray<readonly [number, number]>): void {
  if (ctx.quality === 'low') return;
  const rnd = ctx.rng('frost:outcrops');
  const m = new THREE.Matrix4(); const quat = new THREE.Quaternion(); const e = new THREE.Euler();
  const put = (g: GeoBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, seed: number): void => {
    e.set(rnd() * 0.3 - 0.15, rnd() * Math.PI, rnd() * 0.3 - 0.15);
    boulder(g, m.compose(new THREE.Vector3(x, y, z), quat.setFromEuler(e), new THREE.Vector3(sx, sy, sz)), seed, 0.5);
  };
  const dense = lite(ctx.quality) ? 1.8 : 1;
  for (const [a, b] of ranges) {
    for (const side of [-1, 1] as const) {
      for (let s = a + rnd() * 20; s < b; s += (17 + rnd() * 22) * dense) {
        const d = 26 + rnd() * rnd() * 110;
        const c = mainFrame(ctx, s, 0, 0);
        const f = mainFrame(ctx, s, side * (c.halfWidth + d), 0);
        const y = ctx.ground.heightAt(f.x, f.z);
        if (!(y > c.cy + 1.4) || sharedOf(ctx).clear.blockedByOthers(f.x, y + 1, f.z, 10, -1, s)) continue;
        if (overVaultWayOut(ctx, f.x, y, f.z)) continue;
        // never on a brink: a drift laid across the edge of a high snow slope juts out over the drop as a flat wing
        if ([[8, 0], [-8, 0], [0, 8], [0, -8]].some(([dx, dz]) => !(ctx.ground.heightAt(f.x + dx!, f.z + dz!) > y - 7))) continue;
        const rock = ctx.kit.terrain('rock', f.x, f.z);
        const snow = ctx.kit.custom(shared(ctx).paint('snow'), f.x, f.z, false);
        rock.waterY = -1000;
        if (rnd() < 0.4) {
          // a drift: low, long, lying across the wind. Laid near level, and only where the ground carries it from end to end:
          // tipped, or run out over a fall in the field, it stands in the sky as a flat wing.
          const len = 7 + rnd() * 8; const high = 1 + rnd() * 1.1; const wide = 2.4 + rnd() * 2.4;
          const yaw = rnd() * Math.PI;
          if ([-0.95, -0.55, 0.55, 0.95].some((k) => {
            const x = f.x + Math.cos(yaw) * len * k; const z = f.z - Math.sin(yaw) * len * k;
            return !(ctx.ground.heightAt(x, z) > y - 1.5) || sharedOf(ctx).clear.blockedByOthers(x, y + 1, z, wide + 3, -1, s);
          })) continue;
          e.set(rnd() * 0.06 - 0.03, yaw, rnd() * 0.06 - 0.03);
          boulder(snow, m.compose(new THREE.Vector3(f.x, y - 0.6, f.z), quat.setFromEuler(e), new THREE.Vector3(len, high, wide)), s, 0.5);
          continue;
        }
        const big = 1.8 + rnd() * rnd() * 4.4;
        put(rock, f.x, y + big * 0.05, f.z, big * 1.3, big * (0.6 + rnd() * 0.6), big, s * 1.3);
        put(snow, f.x - 0.2, y + big * 0.55, f.z, big * 0.92, big * 0.3, big * 0.72, s * 2.1);
        for (let k = 0; k < 3; k++) {
          const x = f.x + (rnd() - 0.5) * big * 4; const z = f.z + (rnd() - 0.5) * big * 4;
          const sm = 0.5 + rnd() * 1.1;
          put(k === 2 ? snow : rock, x, ctx.ground.heightAt(x, z) + sm * 0.1, z, sm * 1.4, sm * 0.8, sm, s + k);
        }
      }
    }
  }
}

/** Dress the quay and the station over the stretches of `ranges`. */
export function buildQuay(ctx: BuildContext, owned: Owned, rnd: () => number, ranges: ReadonlyArray<readonly [number, number]>): void {
  for (const [a, b] of ranges) for (const side of [-1, 1] as const) quayFace(ctx, rnd, a, b, side);
  const cranes: ReadonlyArray<readonly [number, 1 | -1]> = [[88, -1], [330, -1], [455, -1], [70, 1], [4655, 1], [4775, -1]];
  for (const [s, side] of cranes) crane(ctx, rnd, s, side);
  let kind = 0;
  for (const [a, b] of ranges) {
    for (const side of [-1, 1] as const) {
      for (let s = a + 6 + rnd() * 14; s < b - 6; s += (lite(ctx.quality) ? 44 : 29) + rnd() * 17) {
        if (inDoorway(s, side, 14) || berth(s, side, 4) || cranes.some(([c, cs]) => cs === side && Math.abs(c - s) < 17)) continue;
        const toward = -side;
        const k = kind++ % 5;
        if (k === 0 || k === 3) {
          const wx = 5 + rnd() * 2.2; const lz = 7 + rnd() * 3.5;
          const site = seat(ctx, s, side, 12 + rnd() * 9, wx, lz);
          if (site) house(ctx, rnd, site, wx, lz, 3.4 + rnd() * 1.4, toward, (['red', 'teal', 'orange', 'navy'] as const)[Math.floor(rnd() * 4)]!);
        } else if (k === 1) {
          const site = seat(ctx, s, side, 21 + rnd() * 6, 9.5, 20);
          if (site) house(ctx, rnd, site, 9.5, 20, 5.8, toward, 'shed');
        } else if (k === 2) {
          const site = seat(ctx, s, side, 15 + rnd() * 5, 8.4, 13.6);
          if (site) containers(ctx, rnd, site);
        } else {
          const n = 2;
          const site = seat(ctx, s, side, 19 + rnd() * 6, 11, n * 11.2);
          if (site) tankFarm(ctx, rnd, site, n);
        }
        // loose gear at the foot of the site
        const gear = seat(ctx, s + 11, side, 5.5 + rnd() * 2, 2.6, 3.4);
        if (gear && !lite(ctx.quality)) {
          const F = new LFrame(gear.x, gear.y, gear.z, gear.yaw);
          for (let i = 0; i < 4; i++) {
            const x = (rnd() - 0.5) * 2; const z = (rnd() - 0.5) * 3;
            if (rnd() < 0.5) paintAt(ctx, i % 2 ? 'red' : 'yellow', gear.x, gear.z).cyl(F.m(x, -0.1, z), 0.42, 0.42, 1.15, 8, 'top');
            else paintAt(ctx, 'timber', gear.x, gear.z).box(F.m(x, 0.5, z, 1.1, 1.0, 1.1, rnd() * TAU));
          }
        }
      }
    }
  }
  // crane rails and a pipe run along the left apron
  const q = createTrackSample();
  for (const [a, b] of lite(ctx.quality) ? [] : ranges) {
    for (let s = a; s < b - 6; s += 8) {
      if (inDoorway(s + 3, -1, 6)) continue;
      ctx.spline.sampleAt(0, s, 0, q);
      const at = (ss: number, o: number, lift: number): THREE.Vector3 => {
        const c = mainFrame(ctx, ss, 0, 0);
        const f = mainFrame(ctx, ss, -(c.halfWidth + o), 0);
        return new THREE.Vector3(f.x, Math.max(groundY(ctx, f.x, f.z, f.y), f.y) + lift, f.z);
      };
      for (const o of [4.6, 6.2]) { const p = at(s, o, 0.14); const n = at(s + 8, o, 0.14); member(paintAt(ctx, 'steel', p.x, p.z), p.x, p.y, p.z, n.x, n.y, n.z, 0.17); }
      const p = at(s, 8.6, 1.15); const n = at(s + 8, 8.6, 1.15);
      member(paintAt(ctx, 'rust', p.x, p.z), p.x, p.y, p.z, n.x, n.y, n.z, 0.46);
      paintAt(ctx, 'steel', p.x, p.z).boxAt(p.x, p.y - 0.72, p.z, 0.5, 1.15, 0.22, q.rz);
    }
  }
  // the station further inland: distant lit windows that give the harbor its depth
  for (const [a, b] of ctx.quality === 'low' ? [] : ranges) {
    for (const side of [-1, 1] as const) {
      for (let s = a + rnd() * 40; s < b; s += (lite(ctx.quality) ? 90 : 48) + rnd() * 30) {
        const site = seat(ctx, s, side, 52 + rnd() * 52, 8, 12);
        if (!site) continue;
        const F = new LFrame(site.x, site.hi, site.z, site.yaw);
        const h = 3.4 + rnd() * 3.4;
        const wall = (['red', 'orange', 'teal', 'navy', 'red', 'shed'] as const)[Math.floor(rnd() * 6)]!;
        const lz = 8 + rnd() * 6;
        paintAt(ctx, wall, site.x, site.z).box(F.m(0, h / 2 - 1.2, 0, 7, h + 2.4, lz));
        paintAt(ctx, 'grey', site.x, site.z).prism(F.m(0, h, 0), gable(7, 2.6, 0.55), lz + 1);
        // a lower wing standing off one end under its own roof, a chimney, a lamp over the door
        const end = rnd() < 0.5 ? -1 : 1;
        paintAt(ctx, wall, site.x, site.z).box(F.m(-side * 0.8, h * 0.3 - 1.2, end * (lz / 2 + 1.9), 4.6, h * 0.6 + 2.4, 3.8));
        paintAt(ctx, 'white', site.x, site.z).prism(F.m(-side * 0.8, h * 0.6, end * (lz / 2 + 1.9)), gable(4.6, 1.5, 0.4), 4.4);
        paintAt(ctx, 'rubber', site.x, site.z).box(F.m(side * 1.4, h + 2.2, -end * lz * 0.24, 0.55, 2.2, 0.55));
        ctx.kit.emissive(PAL.work, 3.0, site.x, site.z).box(F.m(-side * 3.62, 2.35, end * (lz / 2 - 1.1), 0.14, 0.22, 0.5));
        const win = ctx.kit.emissive(PAL.window, 2.4, site.x, site.z);
        for (let k = 0; k < 4; k++) if (rnd() < 0.75) win.box(F.m(-side * 3.56, h * (0.3 + (k % 2) * 0.36), -lz * 0.34 + k * lz * 0.22, 0.08, 0.8, 1.1));
      }
    }
  }
  if (ctx.quality !== 'low') for (const range of ranges) for (const side of [-1, 1] as const) poleLine(ctx, rnd, range, side);
  for (const [s, side, d] of [[52, -1, 7], [214, -1, 8], [398, -1, 7.5], [4700, 1, 7], [4812, -1, 8]] as const) vent(ctx, owned, s, side, d);
}
