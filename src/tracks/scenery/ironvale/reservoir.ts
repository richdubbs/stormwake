/**
 * IRONVALE SECTOR 1: UPPER RESERVOIR & GANTRY GRAVEYARD (s 480 - 1420, +72 m).
 *
 * Dresses the layout objects that dynamic/*.ts already builds (crane / pylon obstacles, barge ramps, the debris raft,
 * the crimson core) with everything around them: shipyard quays with 80 m Goliath gantry cranes (animated trolleys and
 * hooks), the decaying heavy-industrial shore, trash racks round the intake pylons, hazard-buoy chains, the floating
 * timber boom, the swinging crane hook over the right-hand barge and the long-range dam abutments.
 *
 * Each concern lives in its own file (reservoir*.ts); this file orders them and owns disposal.
 */
import * as THREE from 'three/webgpu';
import { Owner } from '../dynamic/gameplayKit';
import type { BuildContext, SceneryModule } from '../kit/types';
import { HoistSystem, hoistPart, buildGantryCrane, type CraneVariant, type LatticeSet } from './reservoirCranes';
import { ChannelGuard, LatticeBatch, Rig, createLatticeMaterial } from './reservoirKit';
import { buildDebrisBoom } from './reservoirBoom';
import { buildBuoys, type BuoyLine } from './reservoirBuoys';
import { buildBargeDressing, buildPylonDressing } from './reservoirDetails';
import { buildCraneHook } from './reservoirHook';
import { buildPier, findPiers } from './reservoirPiers';
import { buildBanks } from './reservoirBanks';
import { buildBoomBarrier, buildIntakeTower, buildRadioMasts } from './reservoirTowers';
import { buildYards, type YardPlan } from './reservoirYards';

/** Edge chains along both soft walls plus short transverse chains that mark the hazard zones. */
function planBuoyLines(ctx: BuildContext, rnd: () => number): BuoyLine[] {
  const lines: BuoyLine[] = [];
  const stride = 20 / Math.pow(ctx.q.density, 0.85);
  for (const side of [-1, 1] as const) {
    const pts: BuoyLine['pts'] = [];
    for (let s = 506; s < 1396; s += stride * (0.85 + 0.3 * rnd())) {
      const hw = ctx.frame(0, s, 0, 0).halfWidth;
      const f = ctx.frame(0, s, side * (hw - 3.4 + (rnd() - 0.5) * 1.4), 0);
      pts.push([f.x, f.y, f.z]);
    }
    lines.push({ pts });
  }
  // hazard-zone chains: intake pylons (both ends), the barge ramps and the debris boom (from each bank toward the ramps)
  const across: Array<{ s: number; u0: number; u1: number }> = [
    { s: 744, u0: -61, u1: -40 }, { s: 744, u0: 61, u1: 40 }, { s: 1118, u0: -61, u1: -40 }, { s: 1118, u0: 61, u1: 40 },
    { s: 1166, u0: -61, u1: -42 }, { s: 1166, u0: 61, u1: 42 }, { s: 1268, u0: -61, u1: -44 }, { s: 1268, u0: 61, u1: 44 },
  ];
  for (const a of across) {
    const n = Math.max(3, Math.round(Math.abs(a.u1 - a.u0) / (stride * 0.45)));
    const pts: BuoyLine['pts'] = [];
    for (let i = 0; i < n; i++) {
      const f = ctx.frame(0, a.s + (rnd() - 0.5) * 2, a.u0 + ((a.u1 - a.u0) * i) / (n - 1), 0);
      pts.push([f.x, f.y, f.z]);
    }
    lines.push({ pts });
  }
  return lines;
}

export interface ReservoirParts {
  banks?: boolean;
  piers?: boolean;
  cranes?: boolean;
  yards?: boolean;
  details?: boolean;
  towers?: boolean;
  barrier?: boolean;
  hook?: boolean;
  boom?: boolean;
  buoys?: boolean;
}

export interface ReservoirInfo {
  piers: number;
  cranes: number;
  yards: number;
  buoys: number;
  /** Instance index of the crane hook's block in the hook-block InstancedMesh (-1 when none). */
  hookHoist: number;
  hookBlock: { x: number; y: number; z: number; length: number } | null;
}

const YARD_PLAN: readonly YardPlan[] = [
  { s: 585, side: -1, kind: 'tanks', w: 60, d: 50, prio: 1 }, { s: 655, side: -1, kind: 'substation', w: 36, d: 30, prio: 2 },
  { s: 700, side: -1, kind: 'silos', w: 40, d: 30, prio: 1 }, { s: 765, side: -1, kind: 'dock', w: 90, d: 46, prio: 1 },
  { s: 845, side: -1, kind: 'containers', w: 52, d: 40, prio: 2 }, { s: 905, side: -1, kind: 'pumps', w: 22, d: 22, prio: 3 },
  { s: 945, side: -1, kind: 'pipes', w: 64, d: 14, prio: 2 }, { s: 990, side: -1, kind: 'slipway', w: 44, d: 26, prio: 2 },
  { s: 1045, side: -1, kind: 'tanks', w: 60, d: 50, prio: 2 }, { s: 1105, side: -1, kind: 'workshop', w: 46, d: 28, prio: 3 },
  { s: 1150, side: -1, kind: 'vehicles', w: 28, d: 22, prio: 3 }, { s: 1200, side: -1, kind: 'substation', w: 36, d: 30, prio: 3 },
  { s: 1260, side: -1, kind: 'containers', w: 52, d: 40, prio: 3 }, { s: 1335, side: 1, kind: 'silos', w: 40, d: 30, prio: 2 },
  { s: 1375, side: 1, kind: 'substation', w: 36, d: 30, prio: 3 }, { s: 1340, side: -1, kind: 'pumps', w: 22, d: 22, prio: 3 },
  // the island inside the reservoir U (seen across the channel from both straights)
  { s: 0, side: 1, kind: 'tanks', w: 54, d: 44, prio: 2, at: { x: 200, z: -430, yaw: 0.2 } },
  { s: 0, side: 1, kind: 'silos', w: 40, d: 30, prio: 1, at: { x: 120, z: -560, yaw: -0.5 } },
  { s: 0, side: 1, kind: 'workshop', w: 46, d: 28, prio: 2, at: { x: 280, z: -520, yaw: 1.2 } },
  { s: 0, side: 1, kind: 'pumps', w: 22, d: 22, prio: 3, at: { x: 250, z: -370, yaw: 0.6 } },
  { s: 0, side: 1, kind: 'substation', w: 36, d: 30, prio: 3, at: { x: 140, z: -450, yaw: -0.2 } },
];

const PIER_WISH: ReadonlyArray<{ s: number; side: 1 | -1; len: number }> = [
  { s: 640, side: -1, len: 76 }, { s: 726, side: -1, len: 76 }, { s: 812, side: -1, len: 76 }, { s: 898, side: -1, len: 76 },
  { s: 984, side: -1, len: 76 }, { s: 1070, side: -1, len: 76 }, { s: 610, side: 1, len: 56 }, { s: 690, side: 1, len: 56 },
  { s: 1280, side: 1, len: 56 },
];

/**
 * Build the sector. `parts` lets tests and tools build a subset (default: everything). Returns counts for checks.
 * Everything animated is registered with ctx.addDynamic; one registered part owns the shared disposal.
 */
export function buildReservoirParts(ctx: BuildContext, parts: ReservoirParts = {}): ReservoirInfo {
  const on = (k: keyof ReservoirParts): boolean => parts[k] !== false;
  const info: ReservoirInfo = { piers: 0, cranes: 0, yards: 0, buoys: 0, hookHoist: -1, hookBlock: null };
  const owner = new Owner();
  const rig = new Rig(ctx);
  const guard = new ChannelGuard(ctx);
  const rnd = ctx.rng('reservoir');
  const lat: LatticeSet = { rust: new LatticeBatch(), yellow: new LatticeBatch(), grey: new LatticeBatch() };
  const hoists = new HoistSystem(ctx, 16);

  // ── quays and gantry cranes ──
  const craneCount = on('cranes') ? (ctx.quality === 'ultra' ? 8 : ctx.quality === 'high' ? 6 : ctx.quality === 'medium' ? 4 : 2) : 0;
  const piers = on('piers') ? findPiers(ctx, guard, PIER_WISH, 25, rnd).slice(0, Math.max(craneCount + 1, ctx.quality === 'low' ? 2 : 0)) : [];
  const variants: CraneVariant[] = ['working', 'working', 'abandoned', 'working', 'collapsed', 'working', 'abandoned', 'working'];
  piers.forEach((site, i) => {
    const crane = i < craneCount;
    const pb = buildPier(ctx, rig, site, ctx.rng(`reservoir:pier:${i}`), crane, lat);
    info.piers++;
    // spray where the swell slams the quay face
    ctx.mist.push({ x: site.x, y: site.wy + 0.5, z: site.z, radius: Math.min(30, site.len * 0.4), height: 4, density: 0.35 });
    if (!crane) return;
    const p = site.F.point(site.side * pb.craneO, 0, 0, new THREE.Vector3());
    const variant = variants[i % variants.length]!;
    const built = buildGantryCrane(rig, lat, {
      x: p.x, y: site.deckY, z: p.z, yaw: site.yaw, side: site.side, lz: site.len >= 70 ? 30 : 22, variant,
      paint: i % 3 === 1 ? 'yellow' : 'rust', seed: i,
    }, ctx.rng(`reservoir:crane:${i}`));
    info.cranes++;
    if (built.hoist) hoists.add(built.hoist);
    if (variant === 'working') {
      const ph = i * 1.7;
      ctx.lights.add({
        x: built.lamp.x, y: built.lamp.y, z: built.lamp.z, color: '#ff3a24', intensity: 1400, distance: 70,
        pulse: (t) => (Math.sin(t * 2.4 + ph) > 0.2 ? 1 : 0.15),
      });
    }
  });

  // ── the engineered shore: revetment, ribs, raw-water main, culverts ──
  if (on('banks')) buildBanks(ctx, rig, owner);

  // ── the shipyard bank above the quays ──
  if (on('yards')) info.yards = buildYards(ctx, guard, rig, lat, YARD_PLAN).length;

  // ── layout dressing: trash racks round the pylons, mooring gear round the barge ramps ──
  if (on('details')) {
    buildPylonDressing(ctx, rig, lat);
    buildBargeDressing(ctx, rig);
  }

  // ── landmarks: radio masts, intake tower with trash racks, boom barrier ──
  if (on('towers')) {
    buildRadioMasts(ctx, rig, lat, guard);
    buildIntakeTower(ctx, rig, lat, guard);
  }
  if (on('barrier')) ctx.addDynamic(buildBoomBarrier(ctx, rig, owner));

  // ── the swinging crane hook over the right-hand barge (always added last: it is the final hoist instance) ──
  if (on('hook')) {
    const hook = buildCraneHook(ctx, rig, lat, hoists);
    if (hook) {
      info.hookHoist = hook.hoistIndex;
      info.hookBlock = { ...hook.block, length: hook.length };
    }
  }

  // ── lattice meshes (three materials: clones of the rust / hazard / painted library surfaces) ──
  const matRust = owner.mat(createLatticeMaterial(ctx.materials.surface('rustSteel'), 'reservoir:lattice:rust'));
  const matYellow = owner.mat(createLatticeMaterial(ctx.materials.surface('hazard'), 'reservoir:lattice:yellow'));
  const matGrey = owner.mat(createLatticeMaterial(ctx.materials.surface('paintedSteel'), 'reservoir:lattice:grey'));
  for (const [batch, mat, name] of [[lat.rust, matRust, 'rust'], [lat.yellow, matYellow, 'yellow'], [lat.grey, matGrey, 'grey']] as const) {
    const mesh = batch.build(mat, `reservoir:lattice:${name}`);
    if (mesh) { owner.obj(mesh, ctx.root); owner.geo(mesh.geometry); }
  }

  // ── floating timber debris boom and hazard-buoy chains ──
  if (on('boom')) ctx.addDynamic(buildDebrisBoom(ctx, rig, owner).part);
  if (on('buoys')) {
    const buoys = buildBuoys(ctx, rig, planBuoyLines(ctx, ctx.rng('reservoir:buoyLines')), owner);
    info.buoys = buoys.count;
    ctx.addDynamic(buoys.part);
  }

  ctx.addDynamic(hoistPart(hoists, () => owner.dispose()));
  return info;
}

export const buildReservoir: SceneryModule = (ctx) => {
  if (ctx.layout.id !== 'ironvale') return;
  buildReservoirParts(ctx);
};
