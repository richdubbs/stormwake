/**
 * THE TOPPLED RIG (hidden by an EVENT). Entry: level, in the inner (left) wall of the Whirlpool, but only after the lap-2 rig collapse.
 *
 * Clue (`creaking-rig:derrick`): a small geothermal derrick 26 m tall stands on the inner rim beside the route's mouth with its work
 * lamps lit. Before the collapse it sways a little on a six-second rhythm (a slow lean, a lit sign that it is working loose); while
 * the big rig falls (catastrophe phase 1) it leans over; once the collapse has landed (phase 2) it lies along the rim like a pier,
 * and the route behind it is open, with its lit posts and lamps. Until then NOTHING of the route is on screen: its posts are group
 * meshes shown only after the collapse and its lamps burn at 0 until then (`live`).
 * The motion is geometry only (a rotation of at most about one degree before, a lean during), never a light.
 */
import * as THREE from 'three/webgpu';
import { GroupSink } from '../../dynamic/propGeo';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { LAMP_COLOR, LAMP_REACH_M, LAMP_CD, MARKER_HEIGHT_M, MARKER_INTENSITY, MARKER_LEFT, MARKER_RIGHT, MARKER_SPACING_M, addPart, lampPulse, nameGroup } from './kit';
import { routePoint, type SecretSite } from './plan';

export const RIG_CLUE = 'creaking-rig';
export const DERRICK_H = 26;
const SWAY_PERIOD_S = 6.4;
const SWAY_RAD = 0.017;

/** A lattice derrick standing on y = 0: four tapering legs, bands, braces, a work deck and a crown with lit lamps. */
function derrick(sink: GroupSink): void {
  const steel = sink.surface('rustSteel');
  const lamp = sink.emissive('#ffcf7a', 2.4);
  const H = DERRICK_H;
  const base = 4.6;
  const top = 1.5;
  const legAt = (k: number, y: number): [number, number] => {
    const half = base + ((top - base) * y) / H;
    return [k & 1 ? half : -half, k & 2 ? half : -half];
  };
  for (let k = 0; k < 4; k++) {
    const [x0, z0] = legAt(k, 0);
    const [x1, z1] = legAt(k, H);
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz, H);
    const pitchAcross = Math.atan2(dx, H);
    const pitchAlong = Math.atan2(dz, H);
    steel.boxAt((x0 + x1) / 2, H / 2, (z0 + z1) / 2, 0.5, len, 0.5, 0, pitchAlong, -pitchAcross);
  }
  for (let y = 4; y < H; y += 5) {
    const half = base + ((top - base) * y) / H;
    steel.boxAt(0, y, -half, half * 2, 0.3, 0.3);
    steel.boxAt(0, y, half, half * 2, 0.3, 0.3);
    steel.boxAt(-half, y, 0, 0.3, 0.3, half * 2);
    steel.boxAt(half, y, 0, 0.3, 0.3, half * 2);
    steel.boxAt(0, y + 2.5, -half, half * 2.2, 0.2, 0.2, 0, 0, 0.7);
  }
  steel.boxAt(0, H + 0.4, 0, top * 2 + 3, 0.8, top * 2 + 3);
  steel.boxAt(0, H + 3, 0, 1.2, 5, 1.2);
  for (const [x, z] of [[1.8, 1.8], [-1.8, 1.8], [1.8, -1.8], [-1.8, -1.8]] as const) lamp.boxAt(x, H + 1.1, z, 0.7, 0.7, 0.7);
  lamp.boxAt(0, H + 5.8, 0, 1.4, 1.4, 1.4);
}

export function buildRig(ctx: BuildContext, site: SecretSite): void {
  const g = site.geo;
  const stand = routePoint(ctx.spline, site.branch, Math.max(10, g.mouthS - 14), -(g.w + 20), 0);

  // the derrick before and after: one geometry, built twice (upright; lying along the rim)
  const up = new THREE.Group();
  nameGroup(up, RIG_CLUE, 'derrick');
  const upSink = new GroupSink(ctx.materials, ctx.q.castShadow);
  derrick(upSink);
  up.add(upSink.flush(`${RIG_CLUE}:tower`));
  up.position.set(stand.x, stand.y, stand.z);
  up.rotation.y = stand.yaw;

  const down = new THREE.Group();
  nameGroup(down, RIG_CLUE, 'fallen');
  const downSink = new GroupSink(ctx.materials, ctx.q.castShadow);
  derrick(downSink);
  const lying = downSink.flush(`${RIG_CLUE}:wreck`);
  lying.rotation.x = Math.PI / 2 - 0.12;
  lying.position.y = 4.4;
  down.add(lying);
  down.position.set(stand.x, stand.y, stand.z);
  down.rotation.y = stand.yaw;
  down.visible = false;

  // the route's posts: group meshes (so they can be held back until the collapse)
  const posts = new THREE.Group();
  nameGroup(posts, `${RIG_CLUE}:route`, 'posts');
  const pSink = new GroupSink(ctx.materials, ctx.q.castShadow);
  const left = pSink.emissive(MARKER_LEFT, MARKER_INTENSITY);
  const right = pSink.emissive(MARKER_RIGHT, MARKER_INTENSITY);
  const f: TrackFrame = {} as TrackFrame;
  for (let s = 8; s <= g.length - 8; s += MARKER_SPACING_M) {
    const hw = ctx.frame(site.branch, s, 0, 0).halfWidth - 1.1;
    ctx.frame(site.branch, s, -hw, MARKER_HEIGHT_M * 0.5, f);
    left.boxAt(f.x, f.y, f.z, 0.7, MARKER_HEIGHT_M, 0.7, f.yaw);
    ctx.frame(site.branch, s, hw, MARKER_HEIGHT_M * 0.5, f);
    right.boxAt(f.x, f.y, f.z, 0.7, MARKER_HEIGHT_M, 0.7, f.yaw);
  }
  posts.add(pSink.flush(`${RIG_CLUE}:route:posts`));
  posts.visible = false;

  // lamps of the route burn only once it exists (the pool reads `pulse` every frame)
  const live = { value: 0 };
  [0.3, 0.55, 0.8].forEach((fr, i) => {
    ctx.frame(site.branch, g.length * fr, 0, 7, f);
    const phase = lampPulse(i * 1.7 + site.branch);
    ctx.lights.add({ x: f.x, y: f.y, z: f.z, color: LAMP_COLOR, intensity: LAMP_CD, distance: LAMP_REACH_M, pulse: (t) => live.value * phase(t) });
  });

  const idx = site.catastrophe;
  addPart(ctx, up, 560, (_dt, time, _cam, world) => {
    const c = world && idx >= 0 ? world.catastrophes[idx] : undefined;
    const phase = c ? c.phase : 0;
    up.visible = phase < 2;
    down.visible = phase === 2;
    posts.visible = phase === 2;
    live.value = phase === 2 ? 1 : 0;
    if (phase === 0) {
      // a slow lean on a six-second rhythm, about one degree: the rig is working loose
      up.rotation.z = Math.sin((time / SWAY_PERIOD_S) * Math.PI * 2) * SWAY_RAD;
    } else if (phase === 1 && c) {
      const t = Math.max(0, Math.min(1, (time - c.triggeredAt) / 3));
      up.rotation.z = SWAY_RAD + t * t * 1.2;
    }
  });
  addPart(ctx, down, 560);
  addPart(ctx, posts, 520);
}
