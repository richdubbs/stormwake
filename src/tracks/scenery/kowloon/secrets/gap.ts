/**
 * ROUTE 5, THE MONORAIL COLLAPSE GAP (secret id 'monorail-gap', hiding 'event', entry 'level', lap 3 only): in the monorail canal
 * (main s 4629-4901) a service bay is sealed into the left wall until the last lap's collapse (the catastrophe `monorailCollapse`,
 * main s 4440 trigger, the span falls at 4755). When it has landed the wall opens: the route climbs through the breach onto what
 * is left of the viaduct, runs along its broken girders (a railcar to launch off, a gold core, a jet) and drops back to the canal.
 *
 * THE CLUE (named `kowloon-clue-gapbreach:*`, readable from the canal 100 m before the bay, on every lap): a sealed SERVICE BAY
 * in the left wall, a steel shutter striped with hazard paint, framed by AMBER LAMPS (a row along the header, one every 4.4 m, each a
 * small lit box: the registered `breachLamps` pattern) with TORN CABLE ENDS hanging from the frame. The shutter is drawn until the
 * collapse has landed (world.catastrophes[i].phase 2) and gone after it; the frame and its lamps stay, now around an opening.
 *
 * THE BROKEN VIADUCT: leaning girders along both sides of the route every 30 m with an amber hazard lamp on each, and the route's
 * rails and lamp standards (rails.ts).
 */
import type { SceneryModule } from '../../kit/types';
import { FLOOR, PAL, SECRET_PATTERNS } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, openingOnWall, slab } from './kit';

export const SEAL_HEIGHT_M = 8;
export const GIRDER_SPACING_M = 30;
/** The catastrophe that opens the route (main s 4440, lap 3). */
export const GAP_CATASTROPHE_ID = 'monorailCollapse';

export const buildGap: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'monorail-gap');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const door = ctx.layout.branches[r.branch]!.doorway;
  const ci = ctx.layout.catastrophes.findIndex((c) => c.id === GAP_CATASTROPHE_ID);

  // ───────────── THE CLUE: the sealed service bay and its amber frame, on the main loop's wall ─────────────
  if (door) {
    const side = door.side;
    const clue = new PropBuilder(ctx, 'kowloon-clue-gapbreach');
    // the seal fills the opening the route's water makes in the wall, and the frame stands 2 m outside it on either end
    const op = openingOnWall(ctx, r.branch, side, door.s0, door.s1) ?? { s0: door.s0 + 16, s1: door.s0 + 34 };
    const s0 = op.s0 - 2;
    const s1 = op.s1 + 2;
    const wallU = (s: number): number => side * (frameAt(ctx, 0, s).halfWidth - 0.2);
    const a = frameAt(ctx, 0, s0, wallU(s0), 0);
    const b = frameAt(ctx, 0, s1, wallU(s1), 0);
    const m = frameAt(ctx, 0, (s0 + s1) / 2, wallU((s0 + s1) / 2), 0);
    // the shutter, flush with the wall (hazard-striped steel): it goes when the collapse has landed
    bar(clue.solid('seal', 'hazard'), a.x, a.y + SEAL_HEIGHT_M / 2, a.z, b.x, b.y + SEAL_HEIGHT_M / 2, b.z, 0.5, SEAL_HEIGHT_M);
    // the amber frame: two uprights, a header, and a row of lamps along the header
    const frame = clue.lit('frame', PAL.amber, FLOOR.lampIntensity);
    for (const p of [a, b]) slab(frame, p.x, p.y, p.z, 0.7, SEAL_HEIGHT_M + 0.8, 0.5, p.yaw);
    bar(frame, a.x, a.y + SEAL_HEIGHT_M + 0.6, a.z, b.x, b.y + SEAL_HEIGHT_M + 0.6, b.z, 0.7, 0.5);
    const lamps = clue.lit('lamps', PAL.ice, FLOOR.lampIntensity + 0.6);
    const lampStep = SECRET_PATTERNS.breachLamps.periodM;
    for (let i = 0; (i + 0.5) * lampStep < s1 - s0; i++) {
      const f = frameAt(ctx, 0, s0 + (i + 0.5) * lampStep, wallU(s0) - side * 0.5, SEAL_HEIGHT_M + 1.4);
      lamps.boxAt(f.x, f.y, f.z, 0.6, 0.5, 0.6, f.yaw);
    }
    // torn cable ends hanging from the header: thin steel with a lit cyan tip
    const cables = clue.solid('cables', 'rubber');
    const tips = clue.lit('tips', PAL.cyan, FLOOR.lampIntensity);
    const rnd = ctx.rng('kowloon:secret:cables');
    for (let i = 0; i < 6; i++) {
      const f = frameAt(ctx, 0, s0 + 2 + rnd() * (s1 - s0 - 4), wallU(s0) - side * 0.9, SEAL_HEIGHT_M + 0.4);
      const len = 1.6 + rnd() * 1.4; // the longest ends 5 m over the water: above any boat
      slab(cables, f.x, f.y - len, f.z, 0.1, len, 0.1, f.yaw);
      tips.boxAt(f.x, f.y - len - 0.1, f.z, 0.16, 0.2, 0.16, f.yaw);
    }
    const meshes = clue.commit({
      cullDist: 460,
      update(_dt, _time, _camera, world): void {
        // before the collapse has landed (or with no race on screen) the bay is sealed
        const landed = ci >= 0 && world !== null && world.catastrophes[ci]?.phase === 2;
        const seal = meshes.get('seal');
        if (seal && seal.visible === landed) seal.visible = !landed;
      },
    });
    ctx.lights.add({ x: m.x + m.rx * -side * 4, y: m.y + 6, z: m.z + m.rz * -side * 4, color: '#ffc27a', intensity: 540, distance: 50 });
  }

  // ───────────── THE BROKEN VIADUCT: leaning girders with hazard lamps ─────────────
  for (const side of [-1, 1] as const) {
    for (let s = 30 + (side < 0 ? 0 : GIRDER_SPACING_M / 2); s < r.length - 24; s += GIRDER_SPACING_M) {
      const foot = edgeFrame(ctx, r.branch, s, side, 0.5, 0);
      if (main.inside(foot.x, foot.y, foot.z, 1.5)) continue;
      const top = edgeFrame(ctx, r.branch, s + 6, side, 4.5, 10);
      bar(kit.surface('rustSteel', foot.x, foot.z, false), foot.x, foot.y - 1, foot.z, top.x, top.y, top.z, 0.7, 0.9);
      kit.emissive(PAL.amber, FLOOR.lampIntensity, top.x, top.z).boxAt(top.x, top.y + 0.4, top.z, 0.6, 0.5, 0.6, top.yaw);
    }
  }
};
