/**
 * FROSTMAW FJORD's timed floodgate (the Lock Cut): the same gate as the shared one in every number the sim knows (opening width
 * and height, the door's closed place and travel), dressed as an old harbour lock gate. A leaf of rusted steel (riveted plate
 * below, an open barred frame above) rides between two stone piers and tall steel lifting towers with peaked heads and raking
 * stays; chains run from a winch on the open crown truss to the leaf and to two counterweights on the outer faces, so the whole
 * works moves when it opens. Stone wing walls lead in, snow lies on every top and icicles hang from the lintel and the leaf's
 * lower edge. Lamps are steady: red while the way is shut, green once it stands open.
 *
 * Local frame as the shared gate: origin on the water at the gate centre, local -Z the direction of travel, +X right.
 */
import * as THREE from 'three/webgpu';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { WorldState } from '../../../../core/contracts';
import type { GateDef } from '../../../../core/types';
import { LFrame } from '../../dynamic/propGeo';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { newUniform } from '../../ironvale/gorgeFx';
import { PAL, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { sharedOf } from '../secrets/kit';
import { boulder, icicleAt } from '../shapes';
import { GroupOut, KitOut, type Out } from './out';
import { lite, member } from './truss';

const SHUT = '#ff4a30';
const OPEN = '#4dff9a';

/** The door's closed place under the opening's sill and its travel, m: the shared gate's (the sim reads the same motion). */
export const FROST_DOOR = { y0: -0.6, over: 0.7, lift: 0.95 } as const;

/** The crown truss over the water for a gate `H` high, and the height of the towers' peaked heads above it, m. */
const crownAt = (H: number): number => H * 2 + 3.8;
const HEAD = 4.6;

interface Rig {
  def: GateDef;
  door: THREE.Group;
  baseY: number;
  travel: number;
  phase: number;
  /** Chains from the crown to the leaf: unit meshes hanging from their top, scaled to length. */
  chains: THREE.Mesh[];
  weights: THREE.Group[];
  weightChains: THREE.Mesh[];
  shut: { value: number };
  open: { value: number };
  level: { v: number };
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function lampMaterial(hex: string, level: { value: number }, name: string): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  const c = new THREE.Color(hex);
  m.colorNode = T.vec3(c.r, c.g, c.b).mul((level as unknown as Node).mul(2.9).add(0.12));
  return m;
}

/** The static works: piers, towers, crown, winch, lintel, wing walls. Returns where the lamps stand (local u, h, a). */
function structure(ctx: BuildContext, def: GateDef, fr: TrackFrame, out: Out, gi: number): Array<[number, number, number]> {
  const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
  const W = def.width;
  const H = def.height;
  const pw = Math.max(2.2, W * 0.14);
  const px = W / 2 + pw / 2;
  const total = W + 2 * pw;
  const crown = crownAt(H);
  const rnd = ctx.rng(`frost:lockgate:${gi}`);
  const fine = !lite(ctx.q.quality);
  const stone = out.terrain('concrete', fr.y);
  const girderPaint = out.paint('grey'); // (a paint that carries snow on its upward faces)
  const rust = out.paint('rust');
  const steel = out.paint('steel');
  const dark = out.paint('rubber');
  const snow = out.terrain('plaster', -1000);
  const p = (u: number, h: number, a: number): THREE.Vector3 => F.point(u, h, a, new THREE.Vector3());
  const bar = (g: typeof steel, u0: number, h0: number, a0: number, u1: number, h1: number, a1: number, t: number): void => {
    const from = p(u0, h0, a0); const to = p(u1, h1, a1);
    member(g, from.x, from.y, from.z, to.x, to.y, to.z, t);
  };

  for (const sd of [-1, 1] as const) {
    const U = sd * px;
    // the stone pier up to the lintel, a stepped cap, a wet dark foot
    stone.box(F.m(U, (H + 1.2 - 3.4) / 2, 0, pw, H + 4.6, 3.4));
    stone.box(F.m(U, H + 1.45, 0, pw + 0.45, 0.5, 3.85));
    dark.box(F.m(U, -0.35, 0, pw + 0.14, 1.25, 3.54));
    // pilaster courses on the face the boats see
    for (let h = 1.7; h < H; h += 2.6) stone.box(F.m(U, h, 1.76, pw * 0.82, 0.34, 0.16));
    boulder(snow, F.m(U + sd * 0.2, H + 1.75, 0.4, pw * 0.56, 0.36, 1.7, rnd() * 6), gi * 31 + sd, 0.28);
    // the open steel tower over the pier: four posts, ring beams, crossed bracing on the outer faces
    const posts: Array<[number, number]> = [[px - 0.72, 1.15], [px - 0.72, -1.15], [px + 0.86, 1.15], [px + 0.86, -1.15]];
    for (const [u, a] of posts) girderPaint.box(F.m(sd * u, (H + 1.7 + crown + 0.4) / 2, a, 0.34, crown - H - 1.3, 0.34));
    const rings = [H + 1.9, H + 5.4, H + 8.9, H + 12.4, crown + 0.15];
    rings.forEach((h, i) => {
      for (const a of [-1.15, 1.15]) girderPaint.box(F.m(sd * (px + 0.07), h, a, 1.9, 0.26, 0.22));
      girderPaint.box(F.m(sd * (px + 0.86), h, 0, 0.22, 0.26, 2.5));
      const next = rings[i + 1];
      if (next === undefined) return;
      for (const a of [-1.15, 1.15]) bar(rust, sd * (px - 0.72), h, a, sd * (px + 0.86), next, a, 0.2);
      bar(rust, sd * (px + 0.86), h, i % 2 ? 1.15 : -1.15, sd * (px + 0.86), next, i % 2 ? -1.15 : 1.15, 0.2);
    });
    // the head over the crown: the posts drawn in to a peak that carries a sheave, a snowed cap and a steady work lantern
    const peak = crown + HEAD;
    for (const [u, a] of posts) bar(girderPaint, sd * u, crown + 0.2, a, sd * (px + 0.07), peak, a * 0.16, 0.3);
    for (const a of [-0.62, 0.62]) girderPaint.box(F.m(sd * (px + 0.07), crown + HEAD * 0.52, a, 1.1, 0.18, 0.16));
    steel.torus(F.m(sd * (px + 0.07), peak - 0.1, 0, 1, 1, 1, 0, Math.PI / 2), 0.62, 0.13, fine ? 12 : 8, 4);
    girderPaint.box(F.m(sd * (px + 0.07), peak + 0.66, 0, 1.5, 0.2, 0.9));
    boulder(snow, F.m(sd * (px + 0.07), peak + 0.92, 0, 0.8, 0.28, 0.55, rnd() * 6), gi * 29 + sd, 0.24);
    const top = p(sd * (px + 0.07), peak + 1.75, 0);
    lantern({ frame: out.paint('steel'), glow: out.glow(PAL.work, 3.0) }, top.x, top.y, top.z, 0.42, fr.yaw);
    // raking stays from high on the tower down to a footing outside the pier: it stands braced, not on legs (only where the
    // footing does not stand in another water: on the loop's side of the Lock Cut the loop runs right under the pier)
    const foot = p(sd * (px + 4.6), 0, 0);
    if (!sharedOf(ctx).clear.blockedColumn(foot.x, foot.z, fr.y - 3, fr.y + H, 2.6, def.branch, def.s)) {
      for (const a of [-1.15, 1.15]) {
        bar(girderPaint, sd * (px + 0.86), H + 12.4, a, sd * (px + 4.6), -0.2, a * 1.5, 0.34);
        bar(rust, sd * (px + 0.86), H + 5.4, a, sd * (px + 2.95), H * 0.52, a * 1.32, 0.2);
      }
      stone.box(F.m(sd * (px + 4.6), -1.2, 0, 1.5, 3.4, 4.6));
    }
    // the leaf's guides down the pier and up the tower
    for (const a of [-0.5, 0.5]) steel.box(F.m(sd * (W / 2 + 0.42), (crown - 0.6) / 2, a, 0.2, crown + 0.6, 0.18));
    // hazard bars up the pier's face: yellow and black, so the narrow way reads from far off
    for (let k = 0; k < 7; k++) {
      const h = 1.2 + k * 1.25;
      out.paint(k % 2 === 0 ? 'yellow' : 'rubber').box(F.m(sd * (W / 2 + 0.34), h, 1.8, 0.5, 1.2, 0.12));
    }
  }

  // the crown: two open trusses (chords, posts and crossed flats, the sky through them), snow lying along their tops
  for (const a of [-0.95, 0.95]) {
    girderPaint.box(F.m(0, crown + 0.45, a, total + 0.9, 0.3, 0.5));
    girderPaint.box(F.m(0, crown + 1.85, a, total + 0.9, 0.3, 0.5));
    const bays = 10;
    for (let i = 0; i <= bays; i++) {
      const u = -total / 2 + (i / bays) * total;
      rust.box(F.m(u, crown + 1.15, a, 0.2, 1.2, 0.2));
      if (i < bays) bar(rust, u, crown + (i % 2 ? 1.75 : 0.55), a, u + total / bays, crown + (i % 2 ? 0.55 : 1.75), a, 0.17);
      if (fine) for (const h of [crown + 0.45, crown + 1.85]) dark.box(F.m(u, h, a + (a > 0 ? 0.27 : -0.27), 0.34, 0.12, 0.06));
    }
  }
  for (let u = -total / 2 + 0.4; u < total / 2; u += total / 6.3) girderPaint.box(F.m(u, crown + 1.85, 0, 0.3, 0.2, 2.1));
  // the winch: a drum on the crown, a spoked gear at each end, a little cabin under a snowed roof
  steel.cyl(F.m(0, crown + 2.75, 0, 1, 1, 1, 0, 0, Math.PI / 2), 0.55, 0.55, W * 0.62, fine ? 10 : 7, 'both');
  for (const sd of [-1, 1] as const) {
    const u = sd * W * 0.32;
    dark.torus(F.m(u, crown + 2.75, 0, 1, 1, 1, Math.PI / 2, Math.PI / 2), 0.95, 0.14, fine ? 14 : 9, 4);
    for (let k = 0; k < 4; k++) {
      const t = (k / 4) * Math.PI;
      bar(dark, u, crown + 2.75 - Math.sin(t) * 0.9, -Math.cos(t) * 0.9, u, crown + 2.75 + Math.sin(t) * 0.9, Math.cos(t) * 0.9, 0.12);
    }
    girderPaint.box(F.m(u, crown + 2.15, 0, 0.5, 0.45, 1.5));
    // the sheave under the crown the leaf's chain runs over
    steel.torus(F.m(sd * W * 0.3, crown + 0.02, 0, 1, 1, 1, Math.PI / 2, Math.PI / 2), 0.4, 0.1, 10, 4);
    steel.torus(F.m(sd * (total / 2 + 0.95), crown + 0.2, 0, 1, 1, 1, 0, Math.PI / 2), 0.42, 0.1, 10, 4);
    girderPaint.box(F.m(sd * (total / 2 + 0.6), crown + 0.75, 0, 1.2, 0.26, 0.5));
  }
  out.paint('navy').box(F.m(-W * 0.02, crown + 2.75, -0.1, 2.5, 1.5, 1.7));
  out.glow(PAL.window, 2.2).box(F.m(-W * 0.02, crown + 2.85, 0.78, 1.5, 0.42, 0.06));
  boulder(snow, F.m(-W * 0.02, crown + 3.62, -0.1, 1.55, 0.36, 1.1, 0.3), gi * 37, 0.24);

  // the lintel beam across the opening, riveted, with its icicles
  rust.box(F.m(0, H + 0.62, 1.22, W + 0.5, 0.82, 0.2));
  girderPaint.box(F.m(0, H + 1.1, 1.22, W + 0.7, 0.18, 0.55));
  girderPaint.box(F.m(0, H + 0.18, 1.22, W + 0.7, 0.16, 0.46));
  for (let u = -W / 2 + 0.4; u < W / 2; u += fine ? 0.7 : 1.6) dark.box(F.m(u, H + 0.84, 1.34, 0.1, 0.1, 0.06));
  const ice = ctx.kit.custom(shared(ctx).ice, fr.x, fr.z, false);
  for (let u = -W / 2 + 0.4; u < W / 2 - 0.3; u += 0.35 + rnd() * 1.15) {
    const q = p(u, H + 0.12, 1.3 + (rnd() - 0.5) * 0.3);
    const len = 0.18 + rnd() * rnd() * 0.95;
    icicleAt(ice, q.x, q.y, q.z, 0.05 + len * 0.08, len, 4);
  }
  // the sill: a dark stone lip under the leaf
  stone.box(F.m(0, -1.0, 0.9, W + 0.3, 0.9, 3.0));

  // the wing walls of the approach: stone, coped, snow and bollards on top, ice along the water
  const lamps: Array<[number, number, number]> = [];
  const phi = 0.42;
  const run = Math.max(8, W * 0.5);
  for (const sd of [-1, 1] as const) {
    const x0 = sd * (W / 2 + pw * 0.6);
    const theta = Math.atan2(-Math.cos(phi), sd * Math.sin(phi));
    stone.prism(F.m(x0, 0, 1.7, 1, 1, 1, theta), [0, -2.6, run, -2.6, run, 1.5, 0, H * 0.72], 1.25);
    const top = (t: number): [number, number, number] => [x0 + sd * Math.sin(phi) * run * t, H * 0.72 + (1.5 - H * 0.72) * t, 1.7 + Math.cos(phi) * run * t];
    // a coping stone along the slope, snow drifted on it in uneven heaps
    stone.prism(F.m(x0, 0, 1.7, 1, 1, 1, theta), [0, H * 0.72, run, 1.5, run, 1.86, 0, H * 0.72 + 0.36], 1.6);
    for (let t = 0.08; t < 0.95; t += 0.11 + rnd() * 0.09) {
      const [u, h, a] = top(t);
      boulder(snow, F.m(u + (rnd() - 0.5) * 0.3, h + 0.32, a, 0.6 + rnd() * 0.35, 0.2 + rnd() * 0.16, 0.55 + rnd() * 0.55, rnd() * 6), gi * 41 + Math.round(t * 50) + sd, 0.34);
    }
    const [tu, th, ta] = top(1);
    dark.cyl(F.m(tu, th - 0.2, ta + 0.2), 0.3, 0.24, 1.1, 7, 'top');
    lamps.push([sd * (W / 2 + pw * 0.72), H * 0.78, 1.95]);
    // a warm lantern at the wall's end
    const l = p(tu, th + 1.35, ta + 0.2);
    lantern({ frame: out.paint('steel'), glow: out.glow(PAL.work, 3.0) }, l.x, l.y, l.z, 0.3, fr.yaw);
  }
  return lamps;
}

/** The leaf: riveted rusted plate, girders that carry snow, hazard bars along its foot and ice hanging under it. */
function leaf(ctx: BuildContext, def: GateDef, out: GroupOut, gi: number): void {
  const dw = def.width + 0.6;
  const dh = def.height + FROST_DOOR.over;
  const F = new LFrame(0, 0, 0, 0);
  const rnd = ctx.rng(`frost:lockleaf:${gi}`);
  const fine = !lite(ctx.q.quality);
  const rust = out.paint('rust');
  const girder = out.paint('grey');
  const steel = out.paint('steel');
  const dark = out.paint('rubber');
  // plate below, where the water bears on it; above it the frame stands open, barred, the far side showing through
  const plate = dh * 0.44;
  rust.box(F.m(0, plate / 2, 0, dw, plate, 0.42));
  const bays = Math.round(dw / 1.25);
  for (let i = 1; i < bays; i++) steel.box(F.m(-dw / 2 + (i / bays) * dw, (plate + dh - 0.18) / 2, 0, 0.14, dh - 0.18 - plate, 0.14));
  const rows = 6;
  for (let i = 0; i <= rows; i++) {
    const h = 0.18 + (i / rows) * (dh - 0.36);
    for (const a of [-0.3, 0.3]) girder.box(F.m(0, h, a, dw - 0.15, 0.3, 0.2));
    if (fine && h < plate + 0.2) for (let u = -dw / 2 + 0.35; u < dw / 2 - 0.25; u += 0.66) {
      for (const a of [-0.42, 0.42]) steel.box(F.m(u, h + 0.02, a, 0.1, 0.1, 0.06));
    }
  }
  const posts = 7;
  for (let i = 0; i <= posts; i++) {
    const u = -dw / 2 + 0.22 + (i / posts) * (dw - 0.44);
    for (const a of [-0.27, 0.27]) rust.box(F.m(u, dh / 2, a, 0.24, dh, 0.14));
  }
  // diagonal flats in the upper panels
  for (let i = 0; i < posts; i++) {
    const u0 = -dw / 2 + 0.22 + (i / posts) * (dw - 0.44);
    const u1 = -dw / 2 + 0.22 + ((i + 1) / posts) * (dw - 0.44);
    const h0 = 0.18 + (3 / rows) * (dh - 0.36); const h1 = 0.18 + (5 / rows) * (dh - 0.36);
    for (const a of [-0.25, 0.25]) member(steel, u0, i % 2 ? h1 : h0, a, u1, i % 2 ? h0 : h1, a, 0.16);
  }
  const bars = 14;
  for (let i = 0; i < bars; i++) {
    const u = -dw / 2 + ((i + 0.5) / bars) * dw;
    for (const a of [-0.45, 0.45]) (i % 2 === 0 ? out.paint('yellow') : dark).box(F.m(u, 1.2, a, dw / bars + 0.02, 0.95, 0.04));
  }
  // shoes in the guides, eyes for the chains
  for (const sd of [-1, 1] as const) {
    steel.box(F.m(sd * (dw / 2 - 0.06), dh / 2, 0, 0.14, dh, 0.74));
    steel.box(F.m(sd * def.width * 0.3, dh + 0.16, 0, 0.5, 0.36, 0.3));
  }
  const ice = out.deck(-1000);
  for (let u = -dw / 2 + 0.3; u < dw / 2 - 0.3; u += 0.28 + rnd() * 0.9) {
    const len = 0.15 + rnd() * rnd() * 0.8;
    icicleAt(ice, u, 0.04, (rnd() - 0.5) * 0.3, 0.05 + len * 0.08, len, 4);
  }
}

export const buildFrostGates: SceneryModule = (ctx) => {
  const defs = ctx.layout.gates;
  if (defs.length === 0) return;
  const owned = new Owned();
  const rigs: Rig[] = [];
  const groups: GroupOut[] = [];
  const chainGeo = owned.own(new THREE.CylinderGeometry(0.13, 0.13, 1, 5, 1, true).translate(0, -0.5, 0));

  defs.forEach((def, gi) => {
    const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
    const out = new KitOut(ctx, fr.x, fr.z);
    const lampSpots = structure(ctx, def, fr, out, gi);
    const W = def.width;
    const H = def.height;
    const total = W + 2 * Math.max(2.2, W * 0.14);
    const crown = crownAt(H);

    const door = new GroupOut(ctx, ctx.q.castShadow);
    groups.push(door);
    leaf(ctx, def, door, gi);
    const group = door.flush('gate-door');
    group.position.set(fr.x, fr.y + FROST_DOOR.y0, fr.z);
    group.rotation.y = fr.yaw;
    owned.add(ctx.root, group);

    const chain = (name: string, u: number, h: number): THREE.Mesh => {
      const m = new THREE.Mesh(chainGeo, shared(ctx).paint('steel'));
      m.name = name;
      F.point(u, h, 0, m.position);
      m.userData.noMerge = true;
      m.userData.nonSolid = true;
      owned.add(ctx.root, m);
      return m;
    };
    const chains = ([-1, 1] as const).map((sd) => chain(`frost:gate:chain:${gi}`, sd * W * 0.3, crown - 0.02));
    const weights: THREE.Group[] = [];
    const weightChains: THREE.Mesh[] = [];
    for (const sd of [-1, 1] as const) {
      const block = new GroupOut(ctx, ctx.q.castShadow);
      groups.push(block);
      const L = new LFrame(0, 0, 0, 0);
      block.terrain('concrete', -1000).box(L.m(0, -1.8, 0, 1.6, 3.4, 2.1));
      for (const h of [-0.25, -1.8, -3.35]) block.paint('rust').box(L.m(0, h, 0, 1.78, 0.22, 2.28));
      block.paint('yellow').box(L.m(0, -1.05, 0, 1.66, 0.5, 2.16));
      block.paint('grey').box(L.m(0, 0.02, 0, 0.5, 0.3, 0.4));
      const g = block.flush(`frost:gate:weight:${gi}`);
      F.point(sd * (total / 2 + 0.98), H + 9.5, 0, g.position);
      g.rotation.y = fr.yaw;
      owned.add(ctx.root, g);
      weights.push(g);
      weightChains.push(chain(`frost:gate:weightChain:${gi}`, sd * (total / 2 + 0.98), crown + 0.2));
    }

    // lamps: a red pair over a green pair at each jamb
    const shut = newUniform(1);
    const open = newUniform(0);
    const red = owned.own(lampMaterial(SHUT, shut, 'frostmaw:gateShut'));
    const green = owned.own(lampMaterial(OPEN, open, 'frostmaw:gateOpen'));
    const level = { v: 1 };
    for (const [u, h, a] of lampSpots) {
      for (const [mat, dy, color] of [[red, 0.55, SHUT], [green, -0.55, OPEN]] as const) {
        const q = F.point(u, h + dy, a, new THREE.Vector3());
        const lens = ctx.kit.custom(mat, fr.x, fr.z);
        lens.sphereAt(q.x, q.y, q.z, 0.34, 0.34, 0.34, 8, 6);
        out.paint('rubber').torus(F.m(u, h + dy, a + 0.05, 1, 1, 1, 0, Math.PI / 2), 0.44, 0.09, 10, 4);
        const isShut = color === SHUT;
        const breathe = slowPulse(0.1, gi + dy);
        ctx.lights.add({ x: q.x, y: q.y, z: q.z, color, intensity: 260, distance: 34, pulse: (t) => (isShut ? level.v : 1 - level.v) * breathe(t) });
      }
      out.paint('steel').box(F.m(u, h, a - 0.28, 0.9, 2.2, 0.3));
    }
    ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: Math.max(8, W * 0.7), height: H * 0.55, density: 0.1 });

    rigs.push({
      def, door: group, baseY: fr.y + FROST_DOOR.y0, travel: H + FROST_DOOR.lift, phase: gi * 2.1,
      chains, weights, weightChains, shut, open, level,
    });
  });

  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      for (let i = 0; i < rigs.length; i++) {
        const g = rigs[i]!;
        let open: number;
        if (world) {
          open = world.gateOpen[i] ?? 0;
        } else {
          // menu backdrop: the shared gate's looping cycle with 1.5 s slides
          const p = g.def.period;
          const t = (((time + g.phase) % p) + p) % p;
          const tOpen = p * g.def.openFraction;
          open = t < tOpen ? smooth(0, 1.5, t) * (1 - smooth(tOpen - 1.5, tOpen, t)) : 0;
        }
        g.door.position.y = g.baseY + g.travel * open;
        const top = g.door.position.y + g.def.height + FROST_DOOR.over + 0.2;
        for (const c of g.chains) c.scale.y = Math.max(0.1, c.position.y - top);
        const water = g.baseY - FROST_DOOR.y0;
        g.weights.forEach((w, k) => {
          w.position.y = water + g.def.height + 9.5 - (g.def.height + 5.9) * open;
          const c = g.weightChains[k]!;
          c.scale.y = Math.max(0.1, c.position.y - w.position.y - 0.1);
        });
        const alarm = 1 - smooth(0.7, 0.96, open);
        g.level.v = alarm;
        g.shut.value = alarm;
        g.open.value = 1 - alarm;
      }
    },
    dispose() {
      owned.dispose();
      for (const g of groups) g.dispose();
    },
  };
  ctx.addDynamic(part);
};
