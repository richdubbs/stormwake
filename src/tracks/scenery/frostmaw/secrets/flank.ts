/**
 * THE CALVING FLANK (route 2, 'event' / level, lap 2): a channel through the broken face of the glacier, there only after the
 * lap-2 calving (FROST_CATASTROPHE 'calving'). Before it the water of the route does not exist (the sim and the water hold it back)
 * and nothing of the channel may show; after it a bright ice gorge lies open beside the five new icebergs.
 *
 * WHAT YOU SEE. BEFORE: the glacier's face runs unbroken past the doorway and past the way out (plugs of the same fractured ice
 * stand in both, the lit foot of the wall running along them), split at the doorway by a thin recessed fissure with a faint blue
 * glow inside and steam rising from it (it is there from lap 1: the clue). AFTER (world.catastrophes[calving] phase 2): the plugs
 * have fallen and an ice gorge lies open: a floor under the water, broken walls of lit ice with serrated tops, columns, icicles and
 * snow banks, thin lit rims and an ice lantern every 12 m, three steady cyan lights over the water. The gorge and the plugs are
 * their own meshes (never the kit's merged ones) so the calving can swap them.
 *
 * CLUE: `frost:flank:crack`, the fissure up the glacier face (always visible until the face it splits has fallen).
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import { smoothstep } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { drape } from '../forms';
import { PAL, shared as courseIce } from '../kit';
import { boulder } from '../shapes';
import { secretExits } from '../terrainStyle';
import { buildHallDetail, hangIcicle } from './detail';
import { MouthWall, fissure, layFissures } from './doorway';
import { buildMassif, gridFacing } from './exterior';
import { horn } from './headland';
import {
  ICE, Owned, OwnSink, addLights, buildEdges, buildShell, crossingS, cullAsRoom, makeProp, roomGate, roomMaterials, shellGrid, wallFrame,
  type Clearance, type Room, type RoomBuilder, type ShellOptions,
} from './kit';

/** The fissure: height of its top over the water and its width at the foot, m. */
export const FLANK_CRACK = { top: 19, width: 0.52 } as const;
const GORGE: ShellOptions = { name: 'flank', profile: { floor: true, crownH: 24, gap: 1.6 }, ribs: false, below: 8 };

/**
 * The gorge of a route `length` m long: its floor lies deep, and toward its way out it sinks out of sight. A lit floor 3 m down
 * ends in square steps where it is left out beside the loop, and those showed as a pale slab against the fjord's black water.
 */
const gorgeShell = (length: number): ShellOptions => ({
  ...GORGE,
  profile: (s) => ({ floor: true, crownH: 24, gap: 1.6, floorDepth: 7.8 + 4.7 * smoothstep(length - 150, length - 95, s) }),
});

export const buildCalvingFlank: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const gate = roomGate(ctx, room);

  // the gorge, built from its own meshes and gated by the calving
  const sink = new OwnSink();
  const shell = gorgeShell(room.length);
  buildShell(ctx, shared.clear, room, sink, shell);
  // its outer ice never reaches across the main channel at any height: from the water it would hang there as a loose slab
  buildMassif(ctx, shared.clear, room, sink, { ...shell, massifClearH: 90 });
  buildHallDetail(ctx, shared.clear, room, sink, shell);
  buildEdges(ctx, shared.clear, room, sink);
  const gorge = sink.meshes(ctx, 'frost:flank:gorge', own);
  // its walls are freshly broken ice, celled and deep blue: in the pale streaked ice of the other halls they showed from the loop
  // as a striped rectangle cut out of the cliff
  for (const mesh of gorge) if (mesh.name.endsWith(':hall')) mesh.material = courseIce(ctx).rift;
  gate.watch(gorge);
  const relief = flutes(ctx, shared.clear, room, shell);
  own.group(relief, ctx.root);
  gate.watch(relief.children);
  addLights(ctx, room, 3, { gate, intensity: 1500 });

  // the glacier face over the doorway window and over the way out: the permanent cliff, and the plugs that stand in both openings
  // until the glacier calves
  const door = new MouthWall(ctx, shared.clear, room);
  const faces = [door, ...secretExits().filter((e) => e.key === 'flank-exit').map((e) => new MouthWall(ctx, shared.clear, room, { s0: e.s0, s1: e.s1, side: e.side === -1 ? -1 : 1 }))];

  faces.forEach((face, i) => face.tear(31.7 + i * 12.9));

  // the fissure up the face (the clue), carved into the plug before the face is built
  const at = crossingS(room);
  const rng = ctx.rng('frost:flank:crack');
  const lines = [
    ...fissure(rng, at, 0.5, Math.PI / 2, FLANK_CRACK.top, FLANK_CRACK.width, 2),
    ...fissure(rng, at - 0.5, 5.5, Math.PI * 0.8, 7, FLANK_CRACK.width * 0.6, 1),
    ...fissure(rng, at + 0.6, 9.5, Math.PI * 0.22, 6, FLANK_CRACK.width * 0.55, 1),
  ];
  door.carve(lines, 1.3, 1.4);

  const plug = new GeoBuilder();
  const foot = new GeoBuilder();
  for (const face of faces) {
    const mid = (face.s0 + face.s1) / 2;
    const w = wallFrame(ctx, room, mid, 0, 0);
    face.build(ctx.kit.terrain('yachtWhite', w.x, w.z), plug);
    face.footLine(foot);
  }
  const plugMesh = new THREE.Mesh(plug.build(true), ctx.kit.terrainMaterial('yachtWhite'));
  plugMesh.name = 'frost:flank:plug';
  const footMesh = new THREE.Mesh(foot.build(false), ctx.materials.emissive(PAL.iceGlow, 1.7));
  footMesh.name = 'frost:flank:plug:foot';
  for (const mesh of [plugMesh, footMesh]) {
    mesh.userData.noMerge = true;
    mesh.userData.nonSolid = true;
    own.mesh(mesh, ctx.root);
  }

  // what is left of the plugs once they have fallen: the torn edges of both openings
  const torn = tornEdges(ctx, shared.clear, faces);
  own.group(torn, ctx.root);
  gate.watch(torn.children);

  const core = new GeoBuilder();
  const seam = new GeoBuilder();
  seam.waterY = door.water[0]!;
  layFissures(door, lines, core, seam);
  const prop = makeProp('frost:flank:crack', [
    { builder: core, material: ctx.materials.emissive(ICE.crack.color, ICE.crack.intensity) },
    { builder: seam, material: roomMaterials(ctx).fissure, terrain: true },
  ]);
  own.group(prop, ctx.root);
  const base = door.point(at, 0, 0.6);
  const steam = ctx.fx.mist({ radius: 2.6, height: 7, density: 0.15, tint: '#cfeaf6' });
  steam.name = 'frost:flank:steam';
  steam.position.set(base.x, base.y + FLANK_CRACK.top - 3, base.z);
  steam.userData.alwaysVisible = true;
  steam.userData.nonSolid = true;
  own.fx(steam, ctx.root);

  // the plugs and the fissure fall with the calving
  const index = ctx.layout.catastrophes.findIndex((c) => c.id === room.catastrophe);
  ctx.addDynamic({
    update(_dt: number, _time: number, _camera: THREE.Camera, world: WorldState | null): void {
      const standing = !(index >= 0 && world !== null && world.catastrophes[index]?.phase === 2);
      if (plugMesh.visible !== standing) {
        plugMesh.visible = standing;
        footMesh.visible = standing;
        for (const child of prop.children) child.visible = standing;
      }
    },
    dispose(): void {},
  });
  cullAsRoom(ctx, own, 520);
};

/**
 * The broken rim of the openings the calving leaves in the main loop's face: knots of ice set back into the cliff all round each
 * hole and icicles in clumps from its head, so it reads as torn ice and not as a window cut square. Nothing of it reaches into
 * any channel's clear volume.
 */
function tornEdges(ctx: BuildContext, clear: Clearance, faces: readonly MouthWall[]): THREE.Group {
  const rnd = ctx.rng('frost:flank:torn');
  const ice = new GeoBuilder();
  const snow = new GeoBuilder();
  ice.waterY = faces[0]!.water[0]!;
  snow.waterY = ice.waterY;
  const m = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const e = new THREE.Euler();
  let k = 0;
  const jambs = new GeoBuilder();
  jambs.waterY = ice.waterY;
  for (const [fi, face] of faces.entries()) {
    const { rows, cols, pts, open, water } = face;
    // the upright sides of the opening, gathered into runs: row of the edge -> its foot, head and middle
    const runs = new Map<number, { y0: number; y1: number; x: number; z: number; n: number; water: number }>();
    const isOpen = (r: number, c: number): boolean => r >= 0 && c >= 0 && r < rows - 1 && c < cols - 1 && open[r * (cols - 1) + c] === 1;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        if (!isOpen(r, c)) continue;
        const i00 = r * cols + c; const i01 = i00 + 1; const i10 = i00 + cols; const i11 = i10 + 1;
        for (const [row, a, b] of [[r, i00, i01], [r + 1, i10, i11]] as const) {
          if (isOpen(row === r ? r - 1 : r + 1, c)) continue;
          const run = runs.get(row) ?? { y0: Infinity, y1: -Infinity, x: 0, z: 0, n: 0, water: water[a]! };
          for (const v of [a, b]) {
            run.y0 = Math.min(run.y0, pts[v * 3 + 1]!); run.y1 = Math.max(run.y1, pts[v * 3 + 1]!);
            run.x += pts[v * 3]!; run.z += pts[v * 3 + 2]!; run.n++;
          }
          runs.set(row, run);
        }
        // the head of the hole's quad where it borders solid cliff
        if (!isOpen(r, c + 1) && c + 1 < cols - 1) {
          const a = i01; const b = i11;
          const at = face.point(face.s[r]!, 1, 0);
          const span = Math.hypot(pts[b * 3]! - pts[a * 3]!, pts[b * 3 + 1]! - pts[a * 3 + 1]!, pts[b * 3 + 2]! - pts[a * 3 + 2]!);
          const n = Math.max(1, Math.min(4, Math.round(span / 2.2)));
          for (let j = 0; j < n; j++, k++) {
            const t = (j + 0.2 + rnd() * 0.6) / n;
            const x = pts[a * 3]! + (pts[b * 3]! - pts[a * 3]!) * t;
            const y = pts[a * 3 + 1]! + (pts[b * 3 + 1]! - pts[a * 3 + 1]!) * t;
            const z = pts[a * 3 + 2]! + (pts[b * 3 + 2]! - pts[a * 3 + 2]!) * t;
            if (y - water[a]! < -0.7) continue;
            const big = 0.8 + rnd() * rnd() * 1.9;
            const back = big * (0.15 + rnd() * 0.4);
            const px = x - at.nx * back; const pz = z - at.nz * back;
            const py = y + big * 0.25;
            if (clear.blockedByOthers(px, py, pz, big * 0.7, -1, 0)) continue;
            e.set((rnd() - 0.5) * 0.9, rnd() * 6.3, (rnd() - 0.5) * 0.9);
            const tall = 0.45 + rnd() * 0.4;
            boulder(k % 4 === 0 ? snow : ice, m.compose(new THREE.Vector3(px, py, pz), quat.setFromEuler(e), new THREE.Vector3(big * 1.15, big * tall, big)), k * 2.7, 0.42);
            for (let q = 0; q < 2; q++) {
              const len = 1 + rnd() * rnd() * 5;
              hangIcicle(ice, x + (rnd() - 0.5) * 1.6 + at.nx * 0.2, y - 0.1, z + (rnd() - 0.5) * 1.6 + at.nz * 0.2, 0.2 + len * 0.09, len, 5);
            }
          }
        }
      }
    }
    // down each side the broken ice has run and frozen again: one ragged drape rooted in the cliff, never a stack of blocks
    for (const [row, run] of runs) {
      const at = face.point(face.s[row]!, 1, 0);
      const x = run.x / run.n - at.nx * 0.1; const z = run.z / run.n - at.nz * 0.1;
      const low = Math.max(run.water - 0.9, run.y0 - 0.8);
      if (run.y1 - low < 1.5) continue;
      if ([0.15, 0.5, 0.85].some((t) => clear.blockedByOthers(x, low + (run.y1 - low) * t, z, 1.5, -1, 0))) continue;
      const lift = rnd();
      drape(jambs, {
        x, z, ax: -at.nz, az: at.nx, width: 2.4 + rnd() * 1.8, top: (t) => run.y1 + 0.5 + lift - Math.abs(t) * 0.7, low,
        foot: run.y0 - run.water < 2, radius: 0.8 + rnd() * 0.35, depth: 0.8, seed: 911 + fi * 97 + row * 13, waterY: run.water, rows: 10, seg: 6,
      });
    }
  }
  const behind = new GeoBuilder();
  behind.waterY = ice.waterY;
  for (const face of faces) {
    backIce(clear, face, behind, 31);
    backIce(clear, face, behind, 56);
    rubble(clear, face, ice, snow, rnd);
    backSkin(face, behind);
  }
  return makeProp('frost:flank:torn', [
    { builder: behind, material: courseIce(ctx).rift, terrain: true },
    { builder: ice, material: ctx.kit.terrainMaterial('yachtWhite'), terrain: true },
    { builder: snow, material: ctx.kit.terrainMaterial('plaster'), terrain: true },
    { builder: jambs, material: courseIce(ctx).drape, terrain: true },
  ]);
}

/**
 * The gorge's own walls are tall sheets some eight metres to a facet: pinnacles of ice stand up them from under the water and runs
 * of melt that froze hang from high on them, every few metres on both sides. Where a wall stops to let another channel through,
 * its end was a straight cut from the water to the brim: broken ice stands down it.
 */
function flutes(ctx: BuildContext, clear: Clearance, room: Room, shell: ShellOptions): THREE.Group {
  const rnd = ctx.rng('frost:flank:flutes');
  const ice = new GeoBuilder();
  const q = createTrackSample();
  const grid = shellGrid(ctx, clear, room, shell);
  const { rows, cols, pts } = grid;
  // the three quads of each wall, foot first: columns of a gorge's section run right top to foot, floor, left foot to top
  for (const [wall, upright, brim] of [[2, 2, 0], [cols - 4, cols - 3, cols - 1]] as const) {
    for (let i = 0; i + 2 < rows.length; i++) {
      const here = !grid.omitted(i, wall);
      if (here === !grid.omitted(i + 1, wall)) continue;
      const row = i + 1;
      const p = (j: number): number => (row * cols + j) * 3;
      const water = grid.wys[row * cols + upright]!;
      const top = pts[p(brim) + 1]!;
      const along = rows[row]!;
      ice.waterY = water;
      drape(ice, {
        x: pts[p(upright)]!, z: pts[p(upright) + 2]!, ax: -along.rz, az: along.rx, width: 4.4 + rnd() * 1.8,
        top: (t) => top + 0.4 - Math.abs(t) * (0.6 + rnd()), low: water - 0.9, foot: true, radius: 1.15 + rnd() * 0.35, depth: 1,
        seed: 1201 + i * 31 + wall, waterY: water, rows: 10, seg: 6,
      });
    }
  }
  // (the low preset keeps only the broken wall ends: the gorge is seen on one lap and its triangles are near the ceiling there)
  const sparse = ctx.quality === 'medium' ? 1.45 : 1;
  const free = (x: number, y: number, z: number, s: number, r: number): boolean => !clear.blockedByOthers(x, y, z, r, room.branch, s);
  for (const side of ctx.quality === 'low' ? [] : [-1, 1] as const) {
    let k = side > 0 ? 0 : 1;
    for (let s = 5 + rnd() * 5; s < room.length - 6; s += (5.5 + rnd() * 5) * sparse, k++) {
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const water = q.cy + side * q.halfWidth * q.bankTan;
      // (`past` the wall's own line: the wall's broken skin lies from there to a couple of metres further out)
      const at = (past: number): [number, number] => {
        const u = side * (q.halfWidth + 1.6 + past);
        return [q.cx + q.rx * u, q.cz + q.rz * u];
      };
      ice.waterY = water;
      if (k % 2 === 0) {
        const r = 0.8 + rnd() * 0.6;
        const [x, z] = at(r + 0.35);
        const high = 7 + rnd() * 15;
        if (free(x, water + 2, z, s, r * 2) && free(x, water + high, z, s, r * 1.5)) {
          horn(ice, x, z, water - 2, water + high, r * 0.8, (s * 13) | 0, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5, 8, 7);
        }
      } else {
        const [x, z] = at(0.7);
        const top = water + 15 + rnd() * 8;
        const low = water + 5 + rnd() * 6;
        if (free(x, low, z, s, 2.4) && free(x, top, z, s, 2.4)) {
          drape(ice, {
            x, z, ax: q.tx, az: q.tz, width: 2.4 + rnd() * 2.6, top: (t) => top - Math.abs(t) * 0.5, low, foot: false,
            radius: 0.7 + rnd() * 0.35, depth: 0.6, seed: 733 + k * 17 + side, waterY: water, rows: 7, seg: 5,
          });
        }
      }
    }
  }
  return makeProp('frost:flank:flutes', [{ builder: ice, material: courseIce(ctx).drape, terrain: true }]);
}

/**
 * What the fallen face left heaped at the foot of the opening: broken blocks of every size, half under water, snow on some, packed
 * along the edge of the loop wherever no channel runs.
 */
function rubble(clear: Clearance, face: MouthWall, ice: GeoBuilder, snow: GeoBuilder, rnd: () => number): void {
  const m = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const e = new THREE.Euler();
  let k = 0;
  for (let s = face.s0 + 1.5; s < face.s1 - 1.5; s += 1.6 + rnd() * 2.6, k++) {
    const at = face.point(s, 0, 0);
    const water = at.y;
    const big = 0.9 + rnd() * rnd() * 3.1;
    const back = big * 0.8 + 0.4 + rnd() * rnd() * 5;
    const x = at.x - at.nx * back; const z = at.z - at.nz * back;
    const y = water + big * (0.1 + rnd() * 0.45) - 0.4;
    const tall = 0.55 + rnd() * 0.65;
    e.set((rnd() - 0.5) * 1.1, rnd() * 6.3, (rnd() - 0.5) * 1.1);
    // (it stands wholly behind the loop's edge by its own set back: only the other channels are asked)
    if (clear.blockedByOthers(x, y, z, big * 1.15, 0, s)) continue;
    boulder(k % 3 === 1 ? snow : ice, m.compose(new THREE.Vector3(x, y, z), quat.setFromEuler(e), new THREE.Vector3(big * 1.2, big * tall, big)), 600 + k * 3.1, 0.46);
  }
}

/**
 * Ice standing well back behind an opening of the face, wherever no channel lies behind it: without it the corner of a hole that
 * the gorge's own walls do not reach shows sky through the glacier.
 */
function backIce(clear: Clearance, face: MouthWall, out: GeoBuilder, depth: number): void {
  const { rows, pts, water } = face;
  const cols = face.cols - 1; // (without the column that lies back over the clifftop)
  // (one column of rows more past either end: looked at aslant, the back of a curving face stops short of the opening's corner)
  const wide = rows + 2;
  const back = new Float32Array(wide * cols * 3);
  const wys = new Float32Array(wide * cols);
  const n = face.point(face.s[rows >> 1]!, 1, 0);
  for (let w = 0; w < wide; w++) {
    const r = Math.max(0, Math.min(rows - 1, w - 1));
    const inner = w === 0 ? 1 : w === wide - 1 ? rows - 2 : r; // (the row whose run an end row carries on)
    for (let c = 0; c < cols; c++) {
      const from = (r * face.cols + c) * 3;
      const to = (w * cols + c) * 3;
      const next = (inner * face.cols + c) * 3;
      const ax = pts[from]! - pts[next]!; const az = pts[from + 2]! - pts[next + 2]!;
      const past = inner === r ? 0 : 16 / Math.max(0.5, Math.hypot(ax, az));
      const x = pts[from]! + ax * past; const y = pts[from + 1]!; const z = pts[from + 2]! + az * past;
      const d = depth + (fbm3(x * 0.11, y * 0.07, z * 0.11, 3) - 0.5) * (depth * 0.36);
      back[to] = x - n.nx * d; back[to + 1] = y; back[to + 2] = z - n.nz * d;
      wys[w * cols + c] = water[r * face.cols + c]!;
    }
  }
  // (well clear of the gorge's own walls too: a single pane of it that came through them hung there as a dark square)
  gridFacing(out, wide, cols, back, () => [n.nx, 0.1, n.nz], wys, (r, c) => clear.blockedQuad(back, cols, r, c, 7, -1, 0));
}

/**
 * The other side of the loop's face round an opening. The face is one skin turned to the loop, so from inside the gorge it was
 * not there at all and the torn rim set into it hung in the open sky: the same closed quads again, turned to the gorge.
 */
function backSkin(face: MouthWall, out: GeoBuilder): void {
  const { rows, cols, pts, open, water } = face;
  const skin = new Float32Array(pts.length);
  for (let r = 0; r < rows; r++) {
    const n = face.point(face.s[r]!, 1, 0);
    for (let c = 0; c < cols; c++) {
      const k = (r * cols + c) * 3;
      skin[k] = pts[k]! - n.nx * 1.3; skin[k + 1] = pts[k + 1]!; skin[k + 2] = pts[k + 2]! - n.nz * 1.3;
    }
  }
  const mid = face.point(face.s[rows >> 1]!, 1, 0);
  gridFacing(out, rows, cols, skin, () => [-mid.nx, -0.12, -mid.nz], water, (r, c) => open[r * (cols - 1) + c] === 1);
}
