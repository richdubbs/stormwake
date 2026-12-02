/**
 * ROUTE 4, THE GARAGE SHUTTER (secret id 'garage-shutter', hiding 'timed', entry 'level'): the harbor's multi-storey car deck
 * (main s 3266-3577) has a roll-down shutter in its left wall that is up for five seconds of every nine (the `garage-shutter`
 * gate: period 9 s, open 56 percent). Behind it is the deck's own lane: pillars, bays, a jet of water along the ramp, a gold core
 * and a raft to smash, and a way back out onto the harbor 326 m on.
 *
 * THE CLUE (named `kowloon-clue-shutter:*`, readable from the main loop 100 m before the doorway): a tall LAMP MAST 14 m up beside
 * the wall just before the doorway, with a two-lens signal head turned back toward the oncoming boat: the TOP lens is GREEN while
 * the shutter is up and the BOTTOM lens AMBER while it is down. The lens follows the gate itself (world.gateOpen, or the same
 * period and phase rule as physics/world/gates without a race), so what the lamp shows is what a boat will meet. It changes twice
 * per 9 s: 0.22 Hz, far under core/flashSafety LAMP_MAX_HZ (SECRET_RATES.shutterLampHz, registered as `shutterLamp`). A lit
 * AMBER BAY FRAME on the wall (two uprights and a header) marks the stretch of wall the shutter is in.
 *
 * THE CAR DECK ROUTE: a lit frame (posts, header, amber and white strips) around the shutter itself, concrete pillars along both
 * sides every 24 m with a lit amber band, and the route's rails and lamp standards (rails.ts).
 */
import type { SceneryModule } from '../../kit/types';
import { FLOOR, PAL } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, openingOnWall, post, slab } from './kit';

export const MAST_HEIGHT_M = 14;
export const PILLAR_SPACING_M = 24;
/** Seconds-per-phase of an index-phased gate (physics/world/gates GATE_PHASE), and the rule the lamp uses without a race. */
export const GATE_PHASE_SHARE = 0.37;
export const gateIsUpAt = (period: number, openFraction: number, index: number, time: number): boolean =>
  (((time + index * period * GATE_PHASE_SHARE) % period) + period) % period < openFraction * period;

export const buildGarage: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'garage-shutter');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const door = ctx.layout.branches[r.branch]!.doorway;
  const gi = ctx.layout.gates.findIndex((g) => g.id === 'garage-shutter');
  const gate = gi >= 0 ? ctx.layout.gates[gi]! : null;
  const gateS = gate ? gate.s : 30;

  // ───────────── THE CLUE: the signal mast and the lit bay frame on the main loop's wall ─────────────
  if (door) {
    const side = door.side;
    const clue = new PropBuilder(ctx, 'kowloon-clue-shutter');
    const mastS = door.s0 - 3;
    const hw = frameAt(ctx, 0, mastS).halfWidth;
    const base = frameAt(ctx, 0, mastS, side * (hw + 1.2), 0);
    const steel = clue.solid('mast', 'paintedSteel');
    post(steel, base.x, base.y - 8, base.z, 0.3, MAST_HEIGHT_M + 8, 8);
    // the signal head: a steel box with two lenses facing back down the course toward the oncoming boat
    const headY = base.y + MAST_HEIGHT_M;
    const d = { x: base.tx / (Math.hypot(base.tx, base.tz) || 1), z: base.tz / (Math.hypot(base.tx, base.tz) || 1) };
    steel.boxAt(base.x, headY + 2.2, base.z, 2.6, 5.4, 2.2, base.yaw);
    const lensX = base.x - d.x * 1.3; const lensZ = base.z - d.z * 1.3;
    const green = clue.lit('lampOpen', PAL.green, FLOOR.lampIntensity + 0.6);
    green.sphereAt(lensX, headY + 3.4, lensZ, 1.0, 1.0, 1.0, 10, 6);
    const amber = clue.lit('lampShut', PAL.amber, FLOOR.lampIntensity + 0.6);
    amber.sphereAt(lensX, headY + 1.0, lensZ, 1.0, 1.0, 1.0, 10, 6);
    // the bay frame: two lit uprights and a header on the wall around the first stretch of the doorway
    const bay = clue.lit('bay', PAL.amber, FLOOR.lampIntensity);
    // (the uprights stand 4 m outside the opening the route's water makes in the wall, so no boat drives through one)
    const gap = openingOnWall(ctx, r.branch, side, door.s0, door.s1) ?? { s0: door.s0 + 12, s1: door.s0 + 40 };
    const bayA = frameAt(ctx, 0, gap.s0 - 4, side * (frameAt(ctx, 0, gap.s0 - 4).halfWidth - 0.15), 0);
    const bayB = frameAt(ctx, 0, gap.s1 + 4, side * (frameAt(ctx, 0, gap.s1 + 4).halfWidth - 0.15), 0);
    for (const p of [bayA, bayB]) slab(bay, p.x, p.y, p.z, 0.35, 9, 0.35, p.yaw);
    bar(bay, bayA.x, bayA.y + 9.1, bayA.z, bayB.x, bayB.y + 9.1, bayB.z, 0.4, 0.4);
    // the lens that shows follows the gate
    const meshes = clue.commit({
      cullDist: 480,
      update(_dt, time, _camera, world): void {
        let up: boolean;
        if (gate) up = world ? (world.gateOpen[gi] ?? 0) > 0.5 : gateIsUpAt(gate.period, gate.openFraction, gi, time);
        else up = true;
        const g = meshes.get('lampOpen');
        const a = meshes.get('lampShut');
        if (g && g.visible !== up) g.visible = up;
        if (a && a.visible === up) a.visible = !up;
      },
    });
    const lamp = frameAt(ctx, 0, mastS, side * (hw - 2), MAST_HEIGHT_M - 3);
    ctx.lights.add({ x: lamp.x, y: lamp.y, z: lamp.z, color: '#ffe2b0', intensity: 480, distance: 46 });
  }

  // ───────────── the frame around the shutter on the route ─────────────
  {
    const f = frameAt(ctx, r.branch, gateS, 0, 0);
    const l = edgeFrame(ctx, r.branch, gateS, -1, 0.5);
    const rr = edgeFrame(ctx, r.branch, gateS, 1, 0.5);
    const w = Math.hypot(rr.x - l.x, rr.z - l.z);
    for (const p of [l, rr]) {
      if (main.inside(p.x, p.y, p.z, 1.5)) continue;
      slab(kit.surface('hazard', p.x, p.z, false), p.x, p.y - 0.4, p.z, 1.3, 10, 1.3, p.yaw);
      slab(kit.emissive(PAL.amber, FLOOR.lampIntensity, p.x, p.z), p.x, p.y + 0.5, p.z, 0.3, 8.8, 1.36, p.yaw);
    }
    slab(kit.surface('hazard', f.x, f.z, false), f.x, f.y + 8.9, f.z, w + 1.4, 1.6, 1.4, f.yaw);
    slab(kit.emissive(PAL.ice, FLOOR.lampIntensity, f.x, f.z), f.x, f.y + 8.65, f.z, w - 1, 0.25, 1.46, f.yaw);
    ctx.lights.add({ x: f.x, y: f.y + 6, z: f.z, color: '#ffd9a0', intensity: 520, distance: 48 });
  }

  // ───────────── the car deck: pillars with a lit amber band every 24 m ─────────────
  for (const side of [-1, 1] as const) {
    for (let s = 40 + (side < 0 ? 0 : PILLAR_SPACING_M / 2); s < r.length - 30; s += PILLAR_SPACING_M) {
      const f = edgeFrame(ctx, r.branch, s, side, 0.4);
      if (main.inside(f.x, f.y, f.z, 1.5)) continue;
      slab(kit.surface('concrete', f.x, f.z, false), f.x, f.y - 0.5, f.z, 1.4, 8, 1.4, f.yaw);
      slab(kit.emissive(PAL.amber, FLOOR.railIntensity, f.x, f.z), f.x, f.y + 2.6, f.z, 1.46, 0.22, 1.46, f.yaw);
    }
  }
};
