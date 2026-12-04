/**
 * FROSTMAW FJORD checkpoint gates: no holographic arch and no membrane across the view. Three kinds, chosen by the place:
 *
 *  girder  two solid stone towers on rock footings, old ice banked against them, stand outside the channel and carry a painted
 *          harbor-steel truss on knee braces, high over the water (clear of the HIGHER side of a banked reach), with lanterns
 *          hanging from it and a row of small lamps beneath it that marks the gate;
 *  towers  where a ramp throws boats (and the camera behind them) across the gate's line, or a hidden route runs over it: the two
 *          towers alone, each with a beacon on its head, a lantern on a short bracket and a stack of gate lamps down its inner
 *          face; nothing crosses the way (under a route's channel the tower stops short of its water and carries no beacon);
 *  cave    inside the Aurora Cavern: on each wall a column of fused ice grown from the water into the vault, banded in painted
 *          steel, with a lantern on a bracket and the stack of gate lamps; nothing hangs over the water.
 *
 * Passing one, the nearest gate's lamps and lanterns swell and ease back (0.8 s, one smooth hump), as the shared gates do.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createTrackSample, type CheckpointDef } from '../../../../core/types';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { LFrame } from '../../dynamic/propGeo';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { newUniform } from '../../ironvale/gorgeFx';
import { cluster, crag, lobe } from '../forms';
import { PAL, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { boulder, icicleAt, shard } from '../shapes';
import { KitOut } from './out';
import { girder, lite, member, type At } from './truss';

const FLASH_SECONDS = 0.8;
/** Height of the truss's lower chords over the water at the gate (over its higher side), m. */
export const GATE_H = 13.5;
/** The towers' centres stand this far outside the girder's span, m. */
const TOWER_OUT = 1.8;

export type GateKind = 'girder' | 'towers' | 'cave';

/** Which gate stands at a checkpoint: inside a cave it hangs on the walls; beside a ramp nothing may cross the way. */
export function gateKind(ctx: BuildContext, cp: CheckpointDef): GateKind {
  if (ctx.layout.tunnels.some((t) => t.branch === 0 && t.kind === 'cave' && cp.s > t.s0 && cp.s < t.s1)) return 'cave';
  const thrown = ctx.layout.ramps.some((r) => r.branch === 0 && cp.s > r.s - r.length / 2 - 45 && cp.s < r.s + r.length / 2 + 45);
  return thrown || routeOverhead(ctx, cp) ? 'towers' : 'girder';
}

interface Gate { x: number; z: number; flash: number; mul: number; line: { value: number } }

interface Built { lamps: Array<{ x: number; y: number; z: number; k: number }>; bulbs: THREE.BufferGeometry[] }

/** A stack of three short gate lamps on a face turned toward the way, their middle at (x, y, z); they swell as it is passed. */
function stack(bulbs: THREE.BufferGeometry[], x: number, y: number, z: number, yaw: number): void {
  for (let i = -1; i <= 1; i++) bulbs.push(new THREE.BoxGeometry(0.22, 0.62, 0.34).rotateY(yaw).translate(x, y + i * 1.15, z));
}

export const buildFrostCheckpoints: SceneryModule = (ctx) => {
  const cps = ctx.layout.checkpoints.filter((c) => c.s > 0);
  if (cps.length === 0) return;
  const owned = new Owned();
  const gates: Gate[] = [];
  cps.forEach((cp, gi) => {
    const f = ctx.frame(0, cp.s, 0, 0);
    const kind = gateKind(ctx, cp);
    const built: Built = { lamps: [], bulbs: [] };
    if (kind === 'cave') caveGate(ctx, cp, gi, built);
    else openGate(ctx, cp, gi, kind, built);
    // the gate lamps: their own mesh, so they can swell when the gate is passed
    const swell = newUniform(0);
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.name = 'frostmaw:gateLine';
    const c = new THREE.Color(PAL.lantern);
    const k: Node = swell as unknown as Node;
    mat.colorNode = T.vec3(c.r, c.g, c.b).mul(k.mul(2.6).add(1.5));
    owned.own(mat);
    const geo = owned.own(mergeGeometries(built.bulbs, false)!);
    for (const g of built.bulbs) g.dispose();
    geo.computeBoundingSphere();
    const line = new THREE.Mesh(geo, mat);
    line.name = `checkpoint:frost-line:${gi}`;
    line.userData.noMerge = true;
    owned.add(ctx.root, line);
    const gate: Gate = { x: f.x, z: f.z, flash: 0, mul: 1, line: swell };
    gates.push(gate);
    for (const [n, l] of built.lamps.entries()) {
      const breathe = slowPulse(0.06, gi * 1.3 + n * 0.7);
      ctx.lights.add({ x: l.x, y: l.y, z: l.z, color: PAL.lantern, intensity: l.k, distance: 34, pulse: (t) => gate.mul * breathe(t) });
    }
  });
  const off = ctx.bus.on('checkpoint', (e) => {
    let best: Gate | null = null;
    let bd = Infinity;
    for (const g of gates) {
      const d = (g.x - e.x) ** 2 + (g.z - e.z) ** 2;
      if (d < bd) { bd = d; best = g; }
    }
    if (best) best.flash = 1;
  });
  const part: DynamicPart = {
    update(dt) {
      for (const g of gates) {
        if (g.flash > 0) g.flash = Math.max(0, g.flash - dt / FLASH_SECONDS);
        // up and back in one smooth hump
        const x = 1 - g.flash;
        const p = g.flash <= 0 ? 0 : Math.sin(Math.PI * Math.min(1, x < 0.3 ? x / 0.6 : 0.5 + (x - 0.3) / 1.4));
        g.line.value = p;
        g.mul = 1 + 1.4 * p;
      }
    },
    dispose() { off(); owned.dispose(); },
  };
  ctx.addDynamic(part);
};

/**
 * The height of the lowest water of a hidden route's channel passing within reach of a tower standing at lateral `u` of the main
 * at `s` (the vault's ledge runs over the bay), or null.
 */
function routeWater(ctx: BuildContext, s: number, u: number): number | null {
  const t = ctx.frame(0, s, u, 0);
  const q = createTrackSample();
  let low: number | null = null;
  for (let b = 1; b < ctx.layout.branches.length; b++) {
    const length = ctx.spline.branchInfo(b).length;
    for (let d = 0; d <= length; d += 3) {
      ctx.spline.sampleAt(b, d, 0, q);
      if (Math.hypot(q.cx - t.x, q.cz - t.z) < q.halfWidth + 5 && Math.abs(q.cy - t.y) < 30) low = low === null ? q.cy : Math.min(low, q.cy);
    }
  }
  return low;
}

/** Whether a hidden route's channel runs over the gate's line anywhere between its towers: no girder may be strung there. */
function routeOverhead(ctx: BuildContext, cp: CheckpointDef): boolean {
  const hw = ctx.frame(0, cp.s, 0, 0).halfWidth;
  for (const share of [-1, -0.66, -0.33, 0, 0.33, 0.66, 1]) {
    const water = routeWater(ctx, cp.s, share * hw);
    if (water !== null && water > ctx.frame(0, cp.s, share * hw, 0).y + 6) return true;
  }
  return false;
}

/** The open-air gates: the stone towers, and (kind 'girder') the truss they carry. */
function openGate(ctx: BuildContext, cp: CheckpointDef, gi: number, kind: GateKind, built: Built): void {
  const f = ctx.frame(0, cp.s, 0, 0);
  // the towers stand outside the channel however wide it is there (a tower in the water is one a boat drives through), unless a
  // hidden route runs past on that side: then they keep to the narrower span
  const wide = f.halfWidth + 0.7;
  const P = [-1, 1].some((sd) => routeWater(ctx, cp.s, sd * (wide + TOWER_OUT)) !== null) ? Math.min(f.halfWidth, 31) + 0.7 : wide;
  const F = new LFrame(f.x, f.y, f.z, f.yaw);
  const out = new KitOut(ctx, f.x, f.z);
  const rnd = ctx.rng(`frost:gate:${gi}`);
  const at: At = (u, h, a) => F.point(u, h, a, new THREE.Vector3());
  const waterAt = (u: number): number => ctx.frame(0, cp.s, u, 0).y - f.y;
  // a banked reach raises one edge by metres: the span is measured from the higher water, not the middle
  const rise = Math.max(0, waterAt(-P), waterAt(P));
  const H = GATE_H + rise;
  for (const sd of [-1, 1] as const) {
    const water = waterAt(sd * P);
    const U = sd * (P + TOWER_OUT);
    // the footing: broken rock round a stone plinth that goes down into the water
    const rock = out.terrain('rock', f.y + water);
    boulder(rock, F.m(sd * (P + TOWER_OUT + 2.1), water - 0.4, 0.6, 3.1, 2.4, 3.9, rnd() * 6), gi * 5 + sd, 0.32);
    boulder(rock, F.m(sd * (P + TOWER_OUT + 0.8), water - 1.1, -3.0, 2.0, 1.9, 1.7, rnd() * 6), gi * 7 + sd, 0.34);
    const stone = out.terrain('concrete', f.y + water);
    stone.cyl(F.m(U, water - 5, 0, 1, 1, 1, Math.PI / 8), 2.9, 2.55, 6.3, 8, 'top');
    stone.cyl(F.m(U, water + 1.3, 0, 1, 1, 1, Math.PI / 8), 2.75, 2.5, 0.5, 8, 'top');
    // the tower: a solid stone pier, square on plan, its batter carrying it up past the girder it holds
    const base = water + 1.8;
    // under a hidden route's channel the tower stops short of its water
    const over = routeWater(ctx, cp.s, U);
    const full = (kind === 'towers' ? Math.max(GATE_H, water + 12) : H) + 2.75;
    const top = over === null ? full : Math.max(base + 5, Math.min(full, over - f.y - 2.2));
    stone.cyl(F.m(U, base, 0, 1, 1, 1, Math.PI / 4), 2.25, 1.68, top - base, 4, 'top');
    const steel = out.paint('steel');
    const bandAt = (h: number): void => {
      const r = 2.25 + (1.68 - 2.25) * ((h - base) / (top - base));
      out.paint('steel').cyl(F.m(U, h, 0, 1, 1, 1, Math.PI / 4), r + 0.1, r + 0.09, 0.34, 4, 'both');
    };
    for (const h of [base + (top - base) * 0.34, top - 3.1, top - 0.25]) bandAt(h);
    // snow lies along the head of each of the lower bands: unbroken, the pier stood against the ice as one dark stack
    for (const h of [base + (top - base) * 0.34, top - 3.1]) {
      const r = 2.25 + (1.68 - 2.25) * ((h - base) / (top - base));
      out.paint('white').cyl(F.m(U, h + 0.34, 0, 1, 1, 1, Math.PI / 4), r + 0.2, r - 0.06, 0.26, 4, 'none');
    }
    boulder(out.terrain('plaster', -1000), F.m(U, top + 0.12, 0, 1.55, 0.55, 1.55, rnd() * 6), gi * 11 + sd, 0.26);
    if (kind === 'girder') {
      // knee braces from the tower's face out under the girder: they say who carries whom
      for (const a of [-0.62, 0.62]) {
        const from = at(sd * (P + 0.45), H - 4.4, a);
        const to = at(sd * (P - 3.4), H - 0.05, a);
        member(steel, from.x, from.y, from.z, to.x, to.y, to.z, 0.3);
        const mid = at(sd * (P - 1.4), H - 1.95, a);
        const up = at(sd * (P - 1.4), H, a);
        member(steel, mid.x, mid.y, mid.z, up.x, up.y, up.z, 0.16);
      }
    } else {
      // a beacon on the tower's head and a lantern on a short bracket, both well above anything a boat throws that way
      if (over === null) {
        const b = at(U, top + 1.55, 0);
        lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.4) }, b.x, b.y, b.z, 0.78, f.yaw);
        member(out.paint('steel'), b.x, b.y - 1.6, b.z, b.x, b.y - 0.7, b.z, 0.5);
      }
      const h = top - 2.2;
      const l = at(sd * (P - 1.3), h - 0.9, 0);
      const root = at(sd * (P + 1.0), h, 0); const tip = at(sd * (P - 1.3), h, 0); const knee = at(sd * (P + 0.9), h - 2.1, 0);
      member(out.paint('yellow'), root.x, root.y, root.z, tip.x, tip.y, tip.z, 0.3);
      member(out.paint('steel'), knee.x, knee.y, knee.z, tip.x, tip.y, tip.z, 0.18);
      lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.4) }, l.x, l.y, l.z, 0.5, f.yaw);
      built.lamps.push({ x: l.x, y: l.y, z: l.z, k: 200 });
      const s = at(sd * (P + TOWER_OUT - 1.55), water + 6.2, 0);
      stack(built.bulbs, s.x, s.y, s.z, f.yaw);
      // a painted board behind the stack, so the pair reads as one gate from far down the reach
      const board = at(sd * (P + TOWER_OUT - 1.4), water + 6.2, 0);
      out.paint('yellow').box(new THREE.Matrix4().compose(board, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.yaw), new THREE.Vector3(0.18, 4.4, 1.25)));
    }
    // old ice banked against the pier's outer faces
    const ice = out.ice(f.y + water);
    shard(ice, F.m(sd * (P + TOWER_OUT + 1.9), water - 1.5, 1.4, 1, 1, 1, rnd() * 6, 0.06, -sd * 0.12), 1.9, 0.8, 6.5 + rnd() * 3, 7, rnd, 0.24, 3);
    shard(ice, F.m(sd * (P + TOWER_OUT + 1.2), water - 1.5, -1.9, 1, 1, 1, rnd() * 6, -0.1, -sd * 0.1), 1.35, 0.55, 4.2 + rnd() * 2.4, 6, rnd, 0.24);
    const p = at(sd * (P - 0.25), water + 4.4, 1.5);
    lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.2) }, p.x, p.y, p.z, 0.46, f.yaw);
    const arm = at(sd * (P + 1.0), water + 5.5, 1.35);
    member(out.paint('steel'), p.x, p.y + 0.8, p.z, arm.x, arm.y, arm.z, 0.16);
  }
  if (kind !== 'girder') return;
  girder(out.paint(gi % 2 === 0 ? 'yellow' : 'orange'), out.paint('steel'), at, -P - 0.9, P + 0.9, H, 1.75, 1.5, lite(ctx.quality) ? 8 : Math.max(10, Math.round(P / 2.2)));
  // icicles from the lower chords, short and clear of the sight line
  const frost = ctx.kit.custom(shared(ctx).ice, f.x, f.z, false);
  for (let u = -P + 1.5; u < P - 1.5; u += 1.1 + rnd() * 2.6) {
    const p = at(u, H - 0.15, (rnd() < 0.5 ? -1 : 1) * 0.75);
    const len = 0.3 + rnd() * rnd() * 1.4;
    icicleAt(frost, p.x, p.y, p.z, 0.07 + len * 0.07, len, 4);
  }
  // hanging lanterns
  for (const [n, u] of [-P * 0.5, 0, P * 0.5].entries()) {
    const p = at(u, H - 1.55, 0);
    lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.4) }, p.x, p.y, p.z, 0.42, f.yaw);
    member(out.paint('rubber'), p.x, p.y + 0.7, p.z, p.x, p.y + 1.5, p.z, 0.08);
    built.lamps.push({ x: p.x, y: p.y, z: p.z, k: n === 1 ? 240 : 170 });
  }
  // the row of lamps under the truss. Short separate lamps, not a continuous strip: a strip that long and bright lay on the
  // water ahead as a patch of dotted glints
  const count = Math.max(5, Math.round((P * 2 - 2.8) / 4.6));
  for (let i = 0; i <= count; i++) {
    const p = at(-(P - 1.4) + ((P - 1.4) * 2 * i) / count, H - 0.36, 0.82);
    built.bulbs.push(new THREE.BoxGeometry(0.62, 0.17, 0.17).rotateY(f.yaw).translate(p.x, p.y, p.z));
  }
}

/** The gate in the cavern: a column of fused ice on each wall, from the water into the vault, with its lamps. */
function caveGate(ctx: BuildContext, cp: CheckpointDef, gi: number, built: Built): void {
  const f = ctx.frame(0, cp.s, 0, 0);
  const out = new KitOut(ctx, f.x, f.z);
  const rnd = ctx.rng(`frost:gate:${gi}`);
  const tun = ctx.terrain.tunnels.find((t) => t !== undefined && t.def.branch === 0 && cp.s > t.def.s0 && cp.s < t.def.s1);
  const mats = shared(ctx);
  for (const sd of [-1, 1] as const) {
    const hw = f.halfWidth;
    const w = ctx.frame(0, cp.s, sd * (hw + 1.35), 0);
    const water = ctx.frame(0, cp.s, sd * hw, 0).y;
    const roof = tun ? tun.roofHeightAt(cp.s, sd * (hw - 1.2)) : 7;
    const top = water + Math.max(roof, 6.5) + 3.2;
    const at = (inward: number, y: number, along = 0): THREE.Vector3 => new THREE.Vector3(
      w.x - w.rx * sd * inward + w.tx * along, y, w.z - w.rz * sd * inward + w.tz * along,
    );
    // the column: three lobes of fused ice grown together, the middle one standing in the water on a broad foot
    const ice = ctx.kit.customTerrain(mats.drapeLit, w.x, w.z);
    ice.waterY = water;
    for (const [along, back, r, k] of [[0, 0.25, 1.35, 0], [2.0, -0.55, 0.85, 1], [-1.8, -0.7, 0.95, 2]] as const) {
      const c = at(-back - 0.15, 0, along);
      lobe(ice, { x: c.x, z: c.z, top, bottom: water - 1.2, r, seed: cp.s * 0.31 + sd * 7 + k, waterY: water, rows: 11, seg: 8, foot: true, yaw: w.yaw, squash: 1.15 });
    }
    // rooted back into the wall with rock above and below, so nothing of it stands free
    const rock = out.terrain('rock', water);
    const foot = at(-1.9, 0, 0.4);
    crag(rock, { x: foot.x, z: foot.z, y0: water - 2.2, y1: water + 2.1, rx: 2.3, rz: 3.6, yaw: w.yaw, seed: gi * 31 + sd, layers: 3, sides: 8 });
    const crown = at(-1.6, 0, -0.5);
    crag(rock, { x: crown.x, z: crown.z, y0: top - 3.6, y1: top + 1.2, rx: 2.6, rz: 3.2, yaw: w.yaw + 0.4, seed: gi * 37 - sd, layers: 3, sides: 7 });
    const hang = at(0.35, top - 3.7, 0);
    cluster(ice, hang.x, hang.y, hang.z, w.tx, w.tz, lite(ctx.quality) ? 4 : 8, 3.6, 2.2, water + 6.4, rnd);
    // two painted collars strapped round the middle lobe, the bracket with its lantern, and the gate lamps under it
    const c = at(-0.4, 0, 0);
    for (const y of [water + 1.7, water + 5.7]) out.paint(gi % 2 === 0 ? 'yellow' : 'orange').cyl(new THREE.Matrix4().makeTranslation(c.x, y, c.z), 1.66, 1.6, 0.34, 9, 'both');
    const root = at(0.5, water + 5.9); const tip = at(2.0, water + 5.9); const knee = at(0.7, water + 4.4);
    member(out.paint('steel'), root.x, root.y, root.z, tip.x, tip.y, tip.z, 0.26);
    member(out.paint('steel'), knee.x, knee.y, knee.z, tip.x, tip.y, tip.z, 0.16);
    const l = at(2.0, water + 5.0);
    lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.4) }, l.x, l.y, l.z, 0.52, w.yaw);
    const s = at(1.42, water + 3.0);
    stack(built.bulbs, s.x, s.y, s.z, w.yaw);
    const board = at(1.28, water + 3.0);
    out.paint('steel').box(new THREE.Matrix4().compose(board, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.yaw), new THREE.Vector3(0.14, 3.5, 0.78)));
    built.lamps.push({ x: l.x, y: l.y, z: l.z, k: 220 });
  }
}
