/**
 * CALDERA ABYSS, THE DOORWAY MOUTHS (the secret routes' windows in the main's wall): the terrain style cuts the generic wall face of the
 * main over `calderaSecretMouths()` (60 m of the main's wall, on the side of each level route); this module is the rock that stands in
 * its place: a basalt face that follows the wall's own crest and lean, with an arched opening where the route's DoorwayDef lets the
 * human's boat through, a lit rim round the arch (the main's edge colour of that side) and the same wall as the terrain behind it.
 *
 * The Toppled Rig's doorway is shut until the rig collapses (the physics window opens with the catastrophe): its opening carries a plug
 * of rock that is drawn until the impact, so a window in the rock is only ever there when the boat can fly through it.
 *
 * The face is the style's wall, not a copy of it: its height is `calderaTerrainStyle.wall` (the same function the terrain asks), so a
 * retune of the wall moves the face with it. The seam to the terrain's own wall at either end of the cut is the crest, a pure
 * match of height; the lean and the ledges of the generic wall are approximated (NOT VERIFIED by eye).
 */
import * as THREE from 'three/webgpu';
import type { TrackLayout } from '../../../core/types';
import type { SceneryModule } from '../kit/types';
import type { WallBlend, WallQuery } from '../terrain/styleTypes';
import { GeoBuilder } from '../kit/GeoBuilder';
import { PAL, clamp, site } from './common';
import { calderaFx, ownedPart } from './fxKit';
import { calderaSecretMouths } from './secrets/omit';
import { calderaTerrainStyle } from './terrainStyle';
import { CALDERA_ROUTE_DEFS } from '../../layouts/caldera/routes';

export interface MouthPlan {
  key: string;
  branch: number;
  side: -1 | 1;
  s0: number;
  s1: number;
  /** The doorway's window along the main (the DoorwayDef), or null when the route has none. */
  door: { s0: number; s1: number } | null;
  /** Height of the opening over the water (m). */
  openH: number;
  /** Closed (plugged) until the catastrophe has hit. */
  event: boolean;
}

export interface MouthInfo extends MouthPlan { pieces: number; crest: number; studs: number; plug: boolean }

let lastInfo: MouthInfo[] = [];
/** What the last build made (tests). */
export const mouthsInfo = (): readonly MouthInfo[] => lastInfo;

/**
 * Metres of plain rock face kept at each end of the cut, where the arch's rim meets the terrain's own wall. The doorway window is the
 * cut itself (layouts/secretMouth.ts), so the arch spans the whole window less this seam: a hull is never let through where rock is drawn.
 */
export const ARCH_SEAM_M = 1;

/** The part of the main's wall the arch opens, main distance, or null when the mouth has no doorway or is too short for an arch. */
export function archRange(p: Pick<MouthPlan, 's0' | 's1' | 'door'>): { s0: number; s1: number } | null {
  if (!p.door || !(p.door.s1 > p.s0 && p.door.s0 < p.s1)) return null;
  const a = { s0: Math.max(p.s0 + ARCH_SEAM_M, p.door.s0), s1: Math.min(p.s1 - ARCH_SEAM_M, p.door.s1) };
  return a.s1 - a.s0 > 6 ? a : null;
}

const LEVELS = 7;
const STEP = 5;
/** Lean of the generic basalt face (tan), as terrainStyle's basalt() sets it. */
const LEAN = 0.035;

/** The mouths of the layout's level routes: pure (the layout and the omit hook). */
export function mouthPlans(ctx: { layout: TrackLayout }): MouthPlan[] {
  const out: MouthPlan[] = [];
  for (const m of calderaSecretMouths()) {
    const def = CALDERA_ROUTE_DEFS.find((d) => d.key === m.key);
    if (!def) continue;
    const branch = ctx.layout.branches.findIndex((b) => b.secret?.id === def.secretId);
    if (branch < 1) continue;
    const door = ctx.layout.branches[branch]!.doorway;
    const tunnel = ctx.layout.tunnels.find((t) => t.branch === branch);
    out.push({
      key: m.key, branch, side: m.side, s0: m.s0, s1: m.s1,
      door: door ? { s0: door.s0, s1: door.s1 } : null,
      openH: clamp(tunnel ? tunnel.height * 0.7 : 16, 10, 22),
      event: def.key === 'rig',
    });
  }
  return out;
}

const blend = {} as WallBlend;
const query: WallQuery = {
  branch: 0, s: 0, mainS: 0, side: -1, hw: 30, cy: 0, yEdge: 0, depth: 30, wall: 'hard', slope: 0, seaLevel: calderaTerrainStyle.seaLevel, soft: 0, open: 0,
};

/** Crest of the main's wall over the centre-line water at s on `side` (what the terrain style asks for). */
export function wallCrest(ctx: Parameters<typeof site>[0], s: number, side: -1 | 1): number {
  const f = site(ctx, s, 0, 0);
  query.s = s; query.mainS = s; query.side = side; query.hw = f.halfWidth; query.cy = f.cy;
  query.yEdge = site(ctx, s, side * f.halfWidth, 0).y;
  calderaTerrainStyle.wall(query, blend);
  return (blend.mix < 0.5 ? blend.a : blend.b).H;
}

/** The face grid over main distance [a, b] on `side`; `bottom(s)` is the arch height (0 = to the water) and `top` the crest. */
function faceGrid(
  ctx: Parameters<typeof site>[0], g: GeoBuilder, side: -1 | 1, a: number, b: number, bottom: (s: number) => number, flip: boolean, depth: number,
): number {
  const rows = Math.max(2, Math.ceil((b - a) / STEP) + 1);
  const cols = LEVELS + 3;
  const pts = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    const s = a + ((b - a) * i) / (rows - 1);
    const f = site(ctx, s, 0, 0);
    const hw = f.halfWidth;
    const edge = site(ctx, s, side * hw, 0).y;
    const crest = f.cy + wallCrest(ctx, s, side);
    const yLow = edge + bottom(s) - (bottom(s) > 0 ? 0 : 5);
    for (let j = 0; j < cols; j++) {
      const t = Math.min(1, j / LEVELS);
      const y = yLow + (crest - yLow) * t;
      const above = Math.max(0, y - edge);
      // the lid behind the crest (the last two columns) runs back over the land the terrain keeps
      const lid = j <= LEVELS ? 0 : (j - LEVELS) * 5;
      const rough = 1.1 * Math.sin(s * 0.21 + t * 7.3) * t;
      const u = hw + LEAN * above + rough + lid + depth;
      const p = site(ctx, s, side * u, 0);
      const o = (i * cols + j) * 3;
      pts[o] = p.x; pts[o + 1] = y; pts[o + 2] = p.z;
    }
  }
  g.grid(rows, cols, pts, { flip });
  return rows;
}

export const mouthsModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const plans = mouthPlans(ctx);
  const info: MouthInfo[] = [];
  const owned: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const plugs: Array<{ mesh: THREE.Mesh }> = [];
  for (const p of plans) {
    const mid = (p.s0 + p.s1) / 2;
    const f0 = site(ctx, mid, 0, 0);
    // flip so the face's normal looks into the channel (the right wall mirrors the left)
    const flip = p.side > 0;
    const rock = ctx.kit.surface('rock', f0.cx, f0.cz, false);
    let pieces = 0;
    let studs = 0;
    const door = archRange(p);
    if (door) {
      const sc = (door.s0 + door.s1) / 2;
      const half = (door.s1 - door.s0) / 2;
      const arch = (s: number): number => {
        const x = clamp((s - sc) / half, -1, 1);
        return p.openH * Math.sqrt(Math.max(0, 1 - x * x));
      };
      faceGrid(ctx, rock, p.side, p.s0, door.s0, () => 0, flip, 0);
      faceGrid(ctx, rock, p.side, door.s1, p.s1, () => 0, flip, 0);
      faceGrid(ctx, rock, p.side, door.s0, door.s1, arch, flip, 0);
      pieces = 3;
      // the lit rim: studs along the arch (the main's edge colour of this side), bright enough to find the door in the haze
      const col = p.side < 0 ? PAL.left : PAL.right;
      for (let s = door.s0 + 2; s < door.s1 - 1; s += 4) {
        const f = site(ctx, s, 0, 0);
        const edge = site(ctx, s, p.side * f.halfWidth, 0).y;
        const q = site(ctx, s, p.side * (f.halfWidth + LEAN * arch(s) + 0.3), 0);
        ctx.kit.emissive(col, 3.8, q.x, q.z).boxAt(q.x, edge + arch(s) - 0.4, q.z, 1.1, 0.7, 1.1, q.yaw);
        studs++;
      }
      if (p.event) {
        // the plug: rock across the opening, drawn until the rig has fallen
        const g = new GeoBuilder();
        const rows = Math.max(2, Math.ceil((door.s1 - door.s0) / STEP) + 1);
        const pts = new Float32Array(rows * 3 * 3);
        for (let i = 0; i < rows; i++) {
          const s = door.s0 + ((door.s1 - door.s0) * i) / (rows - 1);
          const f = site(ctx, s, 0, 0);
          const edge = site(ctx, s, p.side * f.halfWidth, 0).y;
          for (let j = 0; j < 3; j++) {
            const y = edge - 5 + ((arch(s) + 5) * j) / 2;
            const q = site(ctx, s, p.side * (f.halfWidth + LEAN * Math.max(0, y - edge) + 0.15), 0);
            const o = (i * 3 + j) * 3;
            pts[o] = q.x; pts[o + 1] = y; pts[o + 2] = q.z;
          }
        }
        g.grid(rows, 3, pts, { flip });
        const geo = g.build(false);
        const mesh = new THREE.Mesh(geo, ctx.materials.surface('rock'));
        mesh.name = 'caldera:mouthPlug';
        mesh.userData.noMerge = true;
        mesh.userData.cullDist = 900;
        mesh.frustumCulled = true;
        ctx.root.add(mesh);
        owned.push(mesh);
        geos.push(geo);
        plugs.push({ mesh });
      }
    } else {
      faceGrid(ctx, rock, p.side, p.s0, p.s1, () => 0, flip, 0);
      pieces = 1;
    }
    info.push({ ...p, pieces, crest: wallCrest(ctx, mid, p.side), studs, plug: p.event && door !== null });
  }
  if (owned.length > 0 || plans.length > 0) {
    ownedPart(ctx, owned, geos, () => {
      // the event route is shut (a rock plug) until the catastrophe has hit
      const open = fx.cat.phase === 2;
      for (const pl of plugs) pl.mesh.visible = !open;
    });
  }
  lastInfo = info;
};
