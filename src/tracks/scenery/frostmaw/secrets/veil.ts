/**
 * THE MELTWATER VEIL (route 5, 'curtain' / level): a cave behind a meltwater fall on the main's right bank that skips both cascade
 * hairpins (the fall itself is the layout's curtain, routes.ts: `curtains`, drawn by the course's curtain visuals; a boat drives
 * through it).
 *
 * WHAT YOU SEE. From the main: a door in the ice cliff, and in it a broken natural arch of ice on boulders, icicles hanging from
 * its span, a sheet of meltwater falling through it with white spray at its foot and a cool cyan glow behind. Through it: a bright
 * cave of broken lit ice with thick arches, columns and snow banks, thin lit rims and an ice lantern every 12 m, three steady cyan
 * lights, running down toward the foot of the cascade. Outside it is a ridge of glacier ice.
 *
 * CLUE: `frost:veil:frame`, the arch of ice round the fall (the spray is `frost:veil:spray`).
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../../core/types';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { rockBlob } from '../../dynamic/propGeo';
import { cluster } from '../forms';
import { shared as courseShared } from '../kit';
import { boulder, facets } from '../shapes';
import { buildHallDetail, hangIcicle } from './detail';
import { MouthWall } from './doorway';
import { VEIL_PROFILE, veilSpan } from './halls';
import { buildMassif } from './exterior';
import {
  Owned, addLights, archSegs, buildEdges, buildShell, cullAsRoom, kitSink, makeProp, roomMaterials, rowAt, wallFrame,
  type Room, type RoomBuilder, type ShellOptions,
} from './kit';

/** The arch round the fall: its feet stand `extra` m past the fall's edges, its span `over` m above its top (sizes in m). */
export const VEIL_FRAME = { radius: 1.25, extra: 2.4, over: 3.2, icicles: 13 } as const;
export { VEIL_PROFILE };

export const buildMeltwaterVeil: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const fall = ctx.layout.curtains.find((c) => c.branch === room.branch);
  const fallS = fall ? fall.s : room.length * 0.1;
  const fallW = fall ? fall.width : 18;
  const fallH = fall ? fall.height : 16;
  // the hall ends while both its walls still stand: further on the loop's clear water takes one of them away, and the other was
  // left hanging beside the way out as a lone square pane of ice
  const [from, to] = veilSpan(fallS, room.length);
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  const sink = kitSink(ctx, mid.x, mid.z, 'melt');
  const opt: ShellOptions = { name: 'veil', s0: from, s1: to, profile: VEIL_PROFILE };
  buildShell(ctx, shared.clear, room, sink, opt);
  buildMassif(ctx, shared.clear, room, sink, opt);
  buildHallDetail(ctx, shared.clear, room, sink, opt);
  buildEdges(ctx, shared.clear, room, sink);
  addLights(ctx, room, 3, { s0: from, s1: to, intensity: 1700, height: 11 });

  // the glacier face over the doorway window
  const face = new MouthWall(ctx, shared.clear, room);
  const here = wallFrame(ctx, room, (face.s0 + face.s1) / 2, 0, 0);
  face.build(ctx.kit.terrain('yachtWhite', here.x, here.z), null, {
    into: ctx.kit.terrain('rock', here.x, here.z), level: (x, z, s) => shared.clear.lowestOther(x, z, 0, s, 2),
  });
  overDoor(ctx, room, from, fallH + 1.4);

  // the broken arch round the fall: a thick noisy tube from a foot on one side, over the fall, down to the other
  const rnd = ctx.rng('frost:veil:frame');
  const half = fallW / 2 + VEIL_FRAME.extra;
  const top = fallH + VEIL_FRAME.over;
  const centre = ctx.frame(room.branch, fallS, 0, 0);
  const rx = centre.rx; const rz = centre.rz; const tx = centre.tx; const tz = centre.tz;
  const at = (u: number, h: number, a: number): [number, number, number] => [centre.x + rx * u + tx * a, centre.y + h, centre.z + rz * u + tz * a];
  const ice = new GeoBuilder();
  ice.waterY = centre.y;
  const RING = 9; const N = 30;
  const pts = new Float32Array((N + 1) * (RING + 1) * 3);
  for (let i = 0; i <= N; i++) {
    const k = i / N;
    const th = Math.PI * k;
    // a squarish arch: steep legs, a broad uneven span
    const cu = -Math.sign(Math.cos(th)) * Math.pow(Math.abs(Math.cos(th)), 0.55) * half;
    const ch = -1.6 + Math.pow(Math.sin(th), 0.42) * (top + 1.6) + 1.3 * (fbm3(k * 7, 3.1, 1, 2) - 0.5) * Math.sin(th);
    const du = i === 0 ? 0 : cu; // the tube's own section stands in the plane of (across the arch, along the route)
    const nth = Math.atan2(ch - top * 0.35, du || -half);
    for (let j = 0; j <= RING; j++) {
      const a = (j / RING) * Math.PI * 2;
      const swell = 1 + 0.55 * Math.pow(1 - Math.sin(th), 3) ;
      const n = fbm3(k * 11 + Math.cos(a) * 1.4, Math.sin(a) * 1.4, 5.3, 3);
      const r = VEIL_FRAME.radius * swell * (0.5 + n * 1.05);
      const off = Math.cos(a) * r;
      pts.set(at(cu + Math.cos(nth) * off, ch + Math.sin(nth) * off, Math.sin(a) * r * 1.35), (i * (RING + 1) + (j % (RING + 1))) * 3);
    }
  }
  ice.grid(N + 1, RING + 1, pts, { closeCols: true, flip: false });
  for (let i = 0; i < VEIL_FRAME.icicles; i++) {
    const k = 0.14 + (0.72 * (i + 0.5 * rnd())) / VEIL_FRAME.icicles;
    const th = Math.PI * k;
    const cu = -Math.sign(Math.cos(th)) * Math.pow(Math.abs(Math.cos(th)), 0.55) * half;
    const ch = -1.6 + Math.pow(Math.sin(th), 0.42) * (top + 1.6) - 0.9;
    const len = 1.3 + rnd() * rnd() * 3.4;
    const p = at(cu * 0.97, ch, (rnd() - 0.5) * 1.6);
    hangIcicle(ice, p[0], p[1], p[2], 0.2 + len * 0.1, len, 5);
  }
  const rock = new GeoBuilder();
  rock.waterY = centre.y;
  for (const sd of [-1, 1] as const) {
    for (let i = 0; i < 4; i++) {
      const r = 1.3 + rnd() * 1.5;
      const p = at(sd * (half + 0.6 + rnd() * 2.4), -0.4 + rnd() * 0.5, (rnd() - 0.5) * 5);
      rockBlob(rock, xf(p[0], p[1], p[2], r, r * 0.75, r * 1.1, rnd() * 6), { seed: i * 3 + sd * 11, seg: 8, rings: 5, amp: 0.34, detail: ctx.q.detail });
    }
  }
  own.group(makeProp('frost:veil:frame', [
    { builder: ice, material: roomMaterials(ctx, 'melt').hall, terrain: true },
    { builder: rock, material: ctx.kit.terrainMaterial('rock'), terrain: true },
  ]), ctx.root);

  sillRubble(ctx, room.branch, fallS, fallS + 30);

  // spray rolling off the foot of the fall, and a cyan glow behind it
  const spray = ctx.fx.mist({ radius: fallW * 0.36, height: 4.5, density: 0.32, tint: '#f2fdff', nearFade: 12 });
  spray.name = 'frost:veil:spray';
  spray.position.set(centre.x, centre.y, centre.z);
  spray.userData.alwaysVisible = true;
  spray.userData.nonSolid = true;
  own.fx(spray, ctx.root);
  ctx.mist.push({ x: centre.x, y: centre.y, z: centre.z, radius: fallW * 0.45, height: 6, density: 0.3 });
  const glow = ctx.frame(room.branch, fallS + 7, 0, 5);
  ctx.lights.add({ x: glow.x, y: glow.y, z: glow.z, color: '#7fe6ff', intensity: 1800, distance: 70 });
  cullAsRoom(ctx, own, 520);
};

/**
 * The ice over the door: the hall behind stands far taller than the fall, and through a mouth of its own height its lit roof hung
 * over the arch as a smooth dome. A broken face of the glacier closes the mouth at route distance `s` from the roof down to
 * `low` metres over the water, bulging and ragged, with icicles along its lower edge. It looks out of the door only.
 */
function overDoor(ctx: BuildContext, room: Room, s: number, low: number): void {
  const rnd = ctx.rng('frost:veil:brow');
  const row = rowAt(ctx, room.branch, s, VEIL_PROFILE, archSegs(ctx));
  const q = createTrackSample();
  ctx.spline.sampleAt(room.branch, s, 0, q);
  const tx = q.tx; const tz = q.tz;
  const roof = row.section.verts.filter((v) => v.h > low - 1.5);
  if (roof.length < 4) return;
  // [share of the way down from the roof to the foot of the face, how far it stands out of the door]; the top is run up and
  // back into the massif over the mouth, so no sliver of sky or hall shows between them
  const DROP: ReadonlyArray<readonly [number, number]> = [[-0.3, -1.4], [0, 0.4], [0.28, 1.5], [0.54, 0.8], [0.79, 2.1], [1, 0.9]];
  const columns = roof.map((v, i) => {
    const end = i === 0 || i === roof.length - 1;
    const foot = Math.min(v.h, low + (fbm3(v.u * 0.31, 2.3, s, 2) - 0.5) * 5 + (rnd() - 0.5) * 1.6);
    const wide = v.u * (end ? 1.1 : 1.06);
    return DROP.map(([k, out]): [number, number, number] => {
      const h = v.h + (k < 0 ? -k * 8 : (foot - v.h) * k) + (k > 0 && k < 1 ? (rnd() - 0.5) * 1.4 : 0);
      const u = wide + (end || k < 0 ? 0 : (rnd() - 0.5) * 1.1);
      const a = out < 0 ? out : end ? 0.2 : out * (0.5 + rnd());
      return [row.cx + row.rx * u - tx * a, row.cy + h, row.cz + row.rz * u - tz * a];
    });
  });
  const here = columns[columns.length >> 1]![0]!;
  const g = ctx.kit.terrain('yachtWhite', here[0], here[2]);
  g.waterY = row.cy;
  // one winding over the whole face, taken from the way it looks on balance: judged triangle by triangle, its ledges were
  // turned over and showed as holes
  const wound: Array<[number, number, number][]> = [];
  for (let i = 0; i + 1 < columns.length; i++) {
    for (let k = 0; k + 1 < DROP.length; k++) {
      wound.push([columns[i]![k]!, columns[i + 1]![k]!, columns[i]![k + 1]!], [columns[i]![k + 1]!, columns[i + 1]![k]!, columns[i + 1]![k + 1]!]);
    }
  }
  let vote = 0;
  for (const [a, b, c] of wound) {
    const nx = (b![1] - a![1]) * (c![2] - a![2]) - (b![2] - a![2]) * (c![1] - a![1]);
    const nz = (b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0]);
    vote -= nx * tx + nz * tz;
  }
  facets(g, new THREE.Matrix4(), wound.flatMap(([a, b, c]) => (vote >= 0 ? [...a!, ...b!, ...c!] : [...a!, ...c!, ...b!])));
  const ice = ctx.kit.customTerrain(courseShared(ctx).drape, here[0], here[2]);
  ice.waterY = row.cy;
  for (let i = 1; i + 1 < columns.length; i += 2) {
    const p = columns[i]![DROP.length - 1]!;
    if (Math.abs(roof[i]!.u) > row.hw) continue;
    cluster(ice, p[0] - tx * 0.3, p[1] + 0.3, p[2] - tz * 0.3, row.rx, row.rz, 2 + Math.floor(rnd() * 5), 1.4 + rnd() * 1.6, 0.8 + rnd() * rnd() * 3.6, row.cy + 11, rnd);
  }
}

/**
 * The low sill between the veil's mouth and the loop beside it, buried under broken ice: snow-capped, clear and glacier blocks
 * heaped along the route just outside its left edge, from a little short of `fallS` to `s1`; where there is no sill they float
 * as floes.
 */
function sillRubble(ctx: BuildContext, branch: number, fallS: number, s1: number): void {
  const rnd = ctx.rng('frost:veil:sill');
  const m = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const e = new THREE.Euler();
  let k = 0;
  for (let s = fallS - 14; s < s1; s += 2.1 + rnd() * 1.5, k++) {
    const big = k % 3 === 0 ? 1.4 + rnd() * 0.8 : 0.65 + rnd() * 0.75;
    const edge = ctx.frame(branch, s, 0, 0);
    const f = ctx.frame(branch, s, -(edge.halfWidth + 0.5 + big * 1.15 + rnd() * 0.8), 0);
    const g = k % 4 === 0 ? ctx.kit.terrain('yachtWhite', f.x, f.z)
      : ctx.kit.custom(k % 4 === 2 ? courseShared(ctx).pale : courseShared(ctx).ice, f.x, f.z, false);
    e.set((rnd() - 0.5) * 0.6, rnd() * 6.3, (rnd() - 0.5) * 0.6);
    const afloat = s < fallS + 1; // the sill starts just past the fall
    const tall = afloat ? 0.45 : k % 5 === 1 ? 1.7 : 0.75 + rnd() * 0.4;
    const y = f.y + (afloat ? 0.1 : 1.7 + big * tall * (0.15 + rnd() * 0.3));
    boulder(g, m.compose(new THREE.Vector3(f.x, y, f.z), quat.setFromEuler(e), new THREE.Vector3(big, big * tall, big * 1.2)), k * 3.9, 0.5);
  }
}
