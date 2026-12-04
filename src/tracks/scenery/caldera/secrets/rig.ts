/**
 * THE TOPPLED RIG (hidden by an EVENT). Entry: level, in the inner (left) wall of the Whirlpool, but only after the lap-2 rig collapse.
 *
 * Clue (`creaking-rig:derrick`): a small geothermal derrick 26 m tall stands on a stack of basalt in the water's edge just past the
 * route's mouth, with its work lamps lit, in full view of both laps. Before the collapse it sways a little on a six-second rhythm (a
 * slow lean, a lit sign that it is working loose); while the big rig falls (catastrophe phase 1) it leans over; once the collapse has
 * landed (phase 2) it lies along the rim like a pier, and the route behind it is open, with its lit lanterns, its lamps and the wreckage
 * and torn pipe of the works strewn down both walls. Until then NOTHING of the route is on screen: its lanterns and wreckage are group
 * meshes shown only after the collapse and its lamps burn at 0 until then (`live`).
 * The motion is geometry only (a rotation of at most about one degree before, a lean during), never a light.
 */
import * as THREE from 'three/webgpu';
import { GroupSink } from '../../dynamic/propGeo';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { boulder, cluster, mast, pipe, talus } from '../art/geo';
import { footing } from '../art/footing';
import { cagedLantern } from '../art/lamp';
import { rock } from '../art/materials';
import { blocksRoute } from '../clear';
import { calderaFx } from '../fxKit';
import { LAMP_COLOR, LAMP_REACH_M, LAMP_CD, MARKER_INTENSITY, MARKER_LEFT, MARKER_RIGHT, MARKER_SPACING_M, addPart, lampPulse, lantern, nameGroup } from './kit';
import type { SecretSite } from './plan';

export const RIG_CLUE = 'creaking-rig';
export const DERRICK_H = 26;
const SWAY_PERIOD_S = 6.4;
const SWAY_RAD = 0.017;
/** The clue stands this far past the route's mouth (main distance, m) and this far outside the main's inner edge (m). */
export const CLUE_PAST_MOUTH_M = 37;
export const CLUE_OFF_EDGE_M = 4.8;

/** A lattice derrick standing on y = 0: heavy legs and braces, a ladder, two decks, a drill string, a crown with lit lamps. */
function derrick(sink: GroupSink): void {
  const steel = sink.surface('rustSteel');
  const paint = sink.surface('paintedSteel');
  const hazard = sink.surface('hazard');
  const lamp = sink.emissive('#ffcf7a', 2.4);
  const H = DERRICK_H;
  // the footing: an open frame of girders on four pile caps with torn anchor rods (a solid slab stood up like a red wall once the
  // derrick lay along the rim)
  for (const e of [-3.85, 3.85]) {
    steel.boxAt(0, 0.4, e, 8.4, 0.62, 0.52);
    steel.boxAt(e, 0.4, 0, 0.52, 0.62, 7.2);
  }
  pipe(steel, -3.7, 0.4, -3.7, 3.7, 0.4, 3.7, 0.2, 5);
  pipe(steel, -3.7, 0.4, 3.7, 3.7, 0.4, -3.7, 0.2, 5);
  for (const [x, z] of [[-3.85, -3.85], [3.85, -3.85], [3.85, 3.85], [-3.85, 3.85]] as const) {
    steel.cylAt(x, -0.45, z, 0.7, 0.54, 1.5, 7, 'both');
    pipe(steel, x, -0.4, z, x * 1.12, -1.8, z * 0.9, 0.11, 4);
  }
  mast(steel, [0, 0.6, 0], [0, H, 0], 7.2, 2.8, 5, 0.62);
  for (const [y, w] of [[H * 0.4, 7.2], [H * 0.78, 5.2]] as const) {
    paint.boxAt(0, y, 0, w, 0.25, w);
    const h = w / 2 - 0.1;
    for (const [x, z] of [[-h, -h], [h, -h], [h, h], [-h, h], [0, h], [0, -h], [h, 0], [-h, 0]] as const) pipe(steel, x, y, z, x, y + 1.15, z, 0.06, 4);
    for (const s of [-h, h]) {
      pipe(steel, -h, y + 1.15, s, h, y + 1.15, s, 0.07, 4);
      pipe(steel, s, y + 1.15, -h, s, y + 1.15, h, 0.07, 4);
    }
  }
  pipe(steel, 0, 0, 0, 0, H + 1, 0, 0.36, 8);
  for (let y = 1.2; y < H; y += 0.8) pipe(steel, -0.4, y, 3.7 - (2.2 * y) / H, 0.4, y, 3.7 - (2.2 * y) / H, 0.05, 3);
  hazard.boxAt(0, H + 0.6, 0, 4.2, 1.1, 4.2);
  steel.boxAt(0, H + 3, 0, 0.7, 4, 0.7);
  // work lamps in iron cages: on the crown block's corners, at the head of the mast and on one rail post of each deck
  for (const [x, z] of [[1.9, 1.9], [-1.9, 1.9], [1.9, -1.9], [-1.9, -1.9]] as const) cagedLantern(steel, lamp, x, H + 1.15, z, 0.62, 0);
  cagedLantern(steel, lamp, 0, H + 5, 0, 0.92, 0);
  for (const [y, w] of [[H * 0.4, 7.2], [H * 0.78, 5.2]] as const) cagedLantern(steel, lamp, w / 2 - 0.1, y + 1.15, w / 2 - 0.1, 0.5, 0);
}

export function buildRig(ctx: BuildContext, site: SecretSite): void {
  calderaFx(ctx);
  const g = site.geo;
  const rnd = ctx.rng('secret:rig');
  const s = g.mouthMainS + CLUE_PAST_MOUTH_M;
  const main = ctx.frame(0, s, 0, 0);
  const stand = { ...ctx.frame(0, s, -(main.halfWidth + CLUE_OFF_EDGE_M), 0) };

  // the stack it stands on: columns out of the sea, in the wall's foot (outside every water)
  {
    const keep = (x: number, z: number): boolean => blocksRoute(ctx, x, stand.y + 1, z, 0.4);
    const k = rock(ctx, 'basalt', stand.x, stand.z, stand.y);
    cluster(k, stand.x, stand.y - 9, stand.z, 4.4, 10.4, rnd, { col: 1.2, taper: 0.92, jitter: 0.06, skip: keep });
    talus(k, stand.x - stand.rx * 1.5, stand.y - 0.8, stand.z - stand.rz * 1.5, 4.6, 6, 1.1, rnd);
  }

  // broken rock along the foot of the route's walls (rock of the island, there before and after the collapse)
  for (const side of [-1, 1] as const) footing(ctx, site.branch, 12, g.length - 16, side, ctx.rng(`secret:rig:footing:${side}`), { every: 16, ribs: 0.7, rise: [5, 8] });

  // the derrick before and after: one geometry, built twice (upright; lying along the rim, down the course)
  const up = new THREE.Group();
  nameGroup(up, RIG_CLUE, 'derrick');
  const upSink = new GroupSink(ctx.materials, ctx.q.castShadow);
  derrick(upSink);
  up.add(upSink.flush(`${RIG_CLUE}:tower`));
  up.position.set(stand.x, stand.y + 1.2, stand.z);
  up.rotation.y = stand.yaw;

  const down = new THREE.Group();
  nameGroup(down, RIG_CLUE, 'fallen');
  const downSink = new GroupSink(ctx.materials, ctx.q.castShadow);
  derrick(downSink);
  const lying = downSink.flush(`${RIG_CLUE}:wreck`);
  lying.rotation.x = -(Math.PI / 2 - 0.1);
  lying.position.y = 2.4;
  down.add(lying);
  down.position.set(stand.x, stand.y + 1.2, stand.z);
  down.rotation.y = stand.yaw;
  down.visible = false;

  // the route's lanterns and the wreckage along it: group meshes (so they can be held back until the collapse)
  const posts = new THREE.Group();
  nameGroup(posts, `${RIG_CLUE}:route`, 'posts');
  const pSink = new GroupSink(ctx.materials, ctx.q.castShadow);
  const stem = pSink.surface('rock');
  const iron = pSink.surface('rustSteel');
  const left = pSink.emissive(MARKER_LEFT, MARKER_INTENSITY);
  const right = pSink.emissive(MARKER_RIGHT, MARKER_INTENSITY);
  const f: TrackFrame = {} as TrackFrame;
  const full = ctx.quality === 'ultra' || ctx.quality === 'high';
  for (let d = 8; d <= g.length - 8; d += MARKER_SPACING_M) {
    const hw = ctx.frame(site.branch, d, 0, 0).halfWidth - 1.1;
    ctx.frame(site.branch, d, -hw, 0, f);
    lantern(stem, iron, left, f.x, f.y, f.z, f.yaw, full);
    ctx.frame(site.branch, d, hw, 0, f);
    lantern(stem, iron, right, f.x, f.y, f.z, f.yaw, full);
  }
  posts.add(pSink.flush(`${RIG_CLUE}:route:posts`));
  posts.visible = false;

  const wreck = new THREE.Group();
  nameGroup(wreck, `${RIG_CLUE}:route`, 'wreckage');
  const wSink = new GroupSink(ctx.materials, ctx.q.castShadow);
  const wsteel = wSink.surface('rustSteel');
  const wpaint = wSink.surface('paintedSteel');
  const wrock = wSink.surface('rock');
  for (let d = 40, k = 0; d < g.length - 30; d += 21 + rnd() * 12, k++) {
    const side = k % 2 === 0 ? -1 : 1;
    const q = { ...ctx.frame(site.branch, d, 0, 0) };
    const a = { ...ctx.frame(site.branch, d, side * (q.halfWidth + 1.2), 0) };
    const b = { ...ctx.frame(site.branch, d + 7 + rnd() * 6, side * (q.halfWidth + 2.6 + rnd()), 0) };
    if (blocksRoute(ctx, a.x, a.y + 1, a.z, 0.6) || blocksRoute(ctx, b.x, b.y + 1, b.z, 0.6)) continue;
    if (k % 3 === 0) {
      // a torn lattice section leaning on the wall
      mast(wsteel, [a.x, a.y - 1, a.z], [b.x, b.y + 4 + rnd() * 6, b.z], 2.4, 1.6, 3, 0.34);
    } else if (k % 3 === 1) {
      // a snapped pipe run with flanges
      pipe(wpaint, a.x, a.y + 1.2 + rnd(), a.z, b.x, b.y + 3 + rnd() * 3, b.z, 0.5, 9);
      wsteel.sphereAt(b.x, b.y + 3.6, b.z, 0.72, 0.72, 0.72, 8, 5);
      pipe(wsteel, a.x, a.y - 1, a.z, a.x, a.y + 1.2, a.z, 0.2, 5);
    } else {
      // a stove-in tank half under water
      wpaint.cylAt(b.x, b.y - 1.6, b.z, 2.1, 1.9, 3.8, 12, 'both');
      wsteel.cylAt(b.x, b.y + 0.4, b.z, 2.22, 2.22, 0.3, 12, 'none');
    }
    boulder(wrock, a.x, a.y - 0.4, a.z, 1.4, 0.9, 1.6, k, rnd() * 6);
  }
  wreck.add(wSink.flush(`${RIG_CLUE}:route:wreckage`));
  wreck.visible = false;

  // lamps of the route burn only once it exists (the pool reads `pulse` every frame)
  const live = { value: 0 };
  [0.3, 0.55, 0.8].forEach((fr, i) => {
    ctx.frame(site.branch, g.length * fr, 0, 7, f);
    const phase = lampPulse(i * 1.7 + site.branch);
    ctx.lights.add({ x: f.x, y: f.y, z: f.z, color: LAMP_COLOR, intensity: LAMP_CD, distance: LAMP_REACH_M, pulse: (t) => live.value * phase(t) });
  });
  const clueLamp = ctx.frame(0, s, -(main.halfWidth - 1.5), 12);
  ctx.lights.add({ x: clueLamp.x, y: clueLamp.y, z: clueLamp.z, color: '#ffcf7a', intensity: 520, distance: 48 });

  const idx = site.catastrophe;
  addPart(ctx, up, 560, (_dt, time, _cam, world) => {
    const c = world && idx >= 0 ? world.catastrophes[idx] : undefined;
    const phase = c ? c.phase : 0;
    up.visible = phase < 2;
    down.visible = phase === 2;
    posts.visible = phase === 2;
    wreck.visible = phase === 2;
    live.value = phase === 2 ? 1 : 0;
    if (phase === 0) {
      // a slow lean on a six-second rhythm, about one degree: the rig is working loose
      up.rotation.z = Math.sin((time / SWAY_PERIOD_S) * Math.PI * 2) * SWAY_RAD;
    } else if (phase === 1 && c) {
      const t = Math.max(0, Math.min(1, (time - c.triggeredAt) / 3));
      up.rotation.z = SWAY_RAD + t * t * 0.5;
      up.rotation.x = -t * t * 0.8;
    }
    if (phase === 0) up.rotation.x = 0;
  });
  addPart(ctx, down, 560);
  addPart(ctx, posts, 520);
  addPart(ctx, wreck, 460);
}
