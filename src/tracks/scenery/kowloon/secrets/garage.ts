/**
 * ROUTE 4, THE GARAGE SHUTTER (secret id 'garage-shutter', hiding 'timed', entry 'level'): the harbor's multi-storey car deck
 * (main s 3266-3577) has a roll-down shutter in its left wall that is up for five seconds of every nine (the `garage-shutter`
 * gate: period 9 s, open 56 percent). Behind it is the deck's own lane: columns, ceiling slabs, half-sunk cars, a jet of water
 * along the ramp, a gold core and a raft to smash, and a way back out onto the harbor 326 m on.
 *
 * THE CLUE (named `kowloon-clue-shutter:*`, readable from the main loop 100 m before the doorway): the front of a CAR PARK built
 * over the doorway: floor slabs with parapets and parked cars above the water, columns either side of the opening with striped
 * shutter guides and a lit amber bay frame, and a SIGNAL HEAD on a mast beside it turned back toward the oncoming boat: the TOP
 * lens GREEN while the shutter is up, the BOTTOM lens AMBER while it is down. The lens follows the gate itself (world.gateOpen, or
 * the same period and phase rule as physics/world/gates without a race), so what the lamp shows is what a boat will meet. It
 * changes twice per 9 s: 0.22 Hz, far under core/flashSafety LAMP_MAX_HZ (SECRET_RATES.shutterLampHz, registered `shutterLamp`).
 *
 * THE CAR DECK ROUTE: a lit frame around the shutter itself, concrete columns with a lit amber band every 24 m, ceiling slabs on
 * cross beams with strip lights, parking bays walled in brick with painted numbers' marks, cars in the flood at both walls, and
 * the route's rails and lamp standards (rails.ts).
 */
import type { SceneryModule } from '../../kit/types';
import { leanAt, L, staticDraw } from '../city/draw';
import { car, frame, railing, type Glow } from '../city/models';
import { FLOOR, PAL } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, openingOnWall, post, slab, wallAt, wallNormal } from './kit';
import { routeFaces } from './walls';

export const MAST_HEIGHT_M = 14;
export const PILLAR_SPACING_M = 24;
/** How far before the doorway window the route's water is looked for on the main loop's wall line, m. */
const OPENING_LEAD_M = 24;
/** The signal mast stands this far before the car park's first column, m. */
const MAST_LEAD_M = 13;
/** Height of the car deck's ceiling over its water, m. */
export const DECK_CEILING_M = 9.6;
/** Seconds-per-phase of an index-phased gate (physics/world/gates GATE_PHASE), and the rule the lamp uses without a race. */
export const GATE_PHASE_SHARE = 0.37;
export const gateIsUpAt = (period: number, openFraction: number, index: number, time: number): boolean =>
  (((time + index * period * GATE_PHASE_SHARE) % period) + period) % period < openFraction * period;

export const buildGarage: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'garage-shutter');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => kit.emissive(color, Math.max(intensity, FLOOR.railIntensity), x, z);
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const door = ctx.layout.branches[r.branch]!.doorway;
  const gi = ctx.layout.gates.findIndex((g) => g.id === 'garage-shutter');
  const gate = gi >= 0 ? ctx.layout.gates[gi]! : null;
  const gateS = gate ? gate.s : 30;

  // ───────────── THE CLUE: the car park's front, the signal mast and the lit bay frame on the main loop's wall ─────────────
  if (door) {
    const side = door.side;
    const clue = new PropBuilder(ctx, 'kowloon-clue-shutter');
    // the front encloses both the opening the route's water makes in the wall (it begins before the 60 m doorway window does) and
    // the doorway the terrain cuts (layouts/secretMouth.ts), whichever reaches further at either end
    const gap = openingOnWall(ctx, r.branch, side, door.s0 - OPENING_LEAD_M, door.s1) ?? { s0: door.s0 + 12, s1: door.s0 + 40 };
    const s0 = Math.min(gap.s0 - 4, door.s0 - 1); const s1 = Math.max(gap.s1 + 4, door.s1 + 1);
    const mastS = s0 - MAST_LEAD_M;
    const hw = frameAt(ctx, 0, mastS).halfWidth;
    const base = frameAt(ctx, 0, mastS, side * (hw - 0.7), 0);
    const steel = clue.solid('mast', 'paintedSteel');
    post(steel, base.x, base.y - 8, base.z, 0.32, MAST_HEIGHT_M + 8, 8);
    // the signal head: a steel box with two hooded lenses facing back down the course toward the oncoming boat
    const headY = base.y + MAST_HEIGHT_M;
    const d = { x: base.tx / (Math.hypot(base.tx, base.tz) || 1), z: base.tz / (Math.hypot(base.tx, base.tz) || 1) };
    steel.boxAt(base.x, headY + 2.2, base.z, 2.4, 5.6, 1.4, base.yaw);
    for (const y of [4.6, 2.2]) steel.boxAt(base.x - d.x * 1.15, headY + y, base.z - d.z * 1.15, 2.4, 0.18, 1.1, base.yaw, 0.12);
    const lensX = base.x - d.x * 0.85; const lensZ = base.z - d.z * 0.85;
    const green = clue.lit('lampOpen', PAL.green, FLOOR.lampIntensity + 0.8);
    green.sphereAt(lensX, headY + 3.4, lensZ, 0.95, 0.95, 0.6, 12, 8);
    const amber = clue.lit('lampShut', PAL.amber, FLOOR.lampIntensity + 0.8);
    amber.sphereAt(lensX, headY + 1.0, lensZ, 0.95, 0.95, 0.6, 12, 8);
    // the bay frame: two lit uprights and a header on the wall around the first stretch of the doorway
    const bay = clue.lit('bay', PAL.amber, FLOOR.lampIntensity);
    const park = clue.textured('carpark');
    // (the uprights stand outside the route's water at the wall line and outside the doorway, so no boat drives through one)
    const P = (s: number, out: number, dy: number): [number, number, number] => { const f = frameAt(ctx, 0, s, side * (frameAt(ctx, 0, s).halfWidth + out), dy); return [f.x, f.y, f.z]; };
    for (const s of [s0, s1]) {
      const f = frameAt(ctx, 0, s, side * (frameAt(ctx, 0, s).halfWidth - 0.5), 0);
      park.box(L.plain, 'concreteWarm', f.x, f.y + 9, f.z, 1.0, 20, 2.0, f.yaw);
      park.box(L.hazard, 'concrete', f.x - side * f.rx * 0.06, f.y + 2.4, f.z - side * f.rz * 0.06, 1.04, 5, 2.06, f.yaw);
      bay.boxAt(f.x - side * f.rx * 0.56, f.y + 4.8, f.z - side * f.rz * 0.56, 0.12, 8.6, 0.34, f.yaw);
    }
    const h0 = P(s0, -1.12, 9.15); const h1 = P(s1, -1.12, 9.15);
    bar(bay, h0[0], h0[1], h0[2], h1[0], h1[1], h1[2], 0.24, 0.36);
    // two floors of parking over the doorway: slab, striped edge, parapet rail, strip lights, cars nosed to the drop
    const colours = ['yellow', 'white', 'red', 'blue', 'silver', 'green'] as const;
    const span = s1 - s0;
    [9.8, 14.2].forEach((y, level) => {
      const n = 4;
      for (let i = 0; i < n; i++) {
        const a = s0 + (span * i) / n; const b = s0 + (span * (i + 1)) / n;
        const p = P(a, 0.9, y); const q = P(b, 0.9, y);
        park.beam(L.deck, 'asphalt', p[0], p[1] + 0.28, p[2], q[0], q[1] + 0.28, q[2], 3.8, 0.14);
        park.beam(L.plain, 'concrete', p[0], p[1], p[2], q[0], q[1], q[2], 3.9, 0.46);
        const e0 = P(a, -1.08, y + 0.05); const e1 = P(b, -1.08, y + 0.05);
        park.beam(L.hazard, 'concrete', e0[0], e0[1], e0[2], e1[0], e1[1], e1[2], 0.16, 0.42);
        const c = P((a + b) / 2, 0.4, y - 0.34);
        leanAt(glow(level ? PAL.ice : PAL.sodium, 2.5, c[0], c[2]), c[0], c[1], c[2], 0.3, 0.1, (b - a) * 0.55, frameAt(ctx, 0, (a + b) / 2).yaw);
        const back = P((a + b) / 2, 2.7, y + 0.4);
        const [nx, nz] = wallNormal(ctx, 0, (a + b) / 2, side);
        park.panel(L.corrugated, 'slate', back[0], back[1], back[2], nx, nz, b - a, 3.9);
        const w = P((a + b) / 2, 0.7, y + 0.35);
        const f = frameAt(ctx, 0, (a + b) / 2);
        if ((i + level) % 4 !== 3) car(park, glow, frame(w[0], w[1], w[2], f.yaw - side * Math.PI / 2), colours[(i * 2 + level * 3) % 6]!, (i + level) % 3 === 0);
        const col = P(a, -0.85, y + 0.4);
        park.box(L.plain, 'concrete', col[0], col[1] + 1.9, col[2], 0.36, 3.8, 0.36);
      }
      railing(park, [0, 0.25, 0.5, 0.75, 1].map((k) => P(s0 + span * k, -1.06, y + 0.3)), 0.95, 'yellow', 0.1);
    });
    const r0 = P(s0, 0.9, 18.6); const r1 = P(s1, 0.9, 18.6);
    park.beam(L.plain, 'concreteWarm', r0[0], r0[1], r0[2], r1[0], r1[1], r1[2], 4.0, 0.5);
    const sg = P((s0 + s1) / 2, -0.9, 19.1);
    const [nx, nz] = wallNormal(ctx, 0, (s0 + s1) / 2, side);
    park.panel(L.signs, 'neonAmber', sg[0], sg[1], sg[2], nx, nz, 9.6, 2.4, 1, 1, 1 / 2.4);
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
    const lamp = frameAt(ctx, 0, mastS, side * (hw - 3), MAST_HEIGHT_M - 3);
    ctx.lights.add({ x: lamp.x, y: lamp.y, z: lamp.z, color: '#ffe2b0', intensity: 520, distance: 46 });
  }

  // ───────────── the frame around the shutter on the route ─────────────
  {
    const f = frameAt(ctx, r.branch, gateS, 0, 0);
    const l = edgeFrame(ctx, r.branch, gateS, -1, 0.5);
    const rr = edgeFrame(ctx, r.branch, gateS, 1, 0.5);
    const w = Math.hypot(rr.x - l.x, rr.z - l.z);
    for (const p of [l, rr]) {
      if (main.inside(p.x, p.y, p.z, 1.5)) continue;
      draw.box(L.hazard, 'concrete', p.x, p.y + 4.6, p.z, 1.3, 10, 1.3, p.yaw);
      slab(kit.emissive(PAL.amber, FLOOR.lampIntensity, p.x, p.z), p.x, p.y + 0.5, p.z, 0.3, 8.8, 1.36, p.yaw);
    }
    draw.box(L.corrugated, 'steel', f.x, f.y + 9.8, f.z, w + 1.4, 1.8, 1.4, f.yaw);
    slab(kit.emissive(PAL.ice, FLOOR.lampIntensity, f.x, f.z), f.x, f.y + 8.65, f.z, w - 1, 0.25, 1.46, f.yaw);
    ctx.lights.add({ x: f.x, y: f.y + 6, z: f.z, color: '#ffd9a0', intensity: 520, distance: 48 });
  }

  // ───────────── the car deck: walls, columns, ceiling, strip lights, drowned cars ─────────────
  for (const side of [-1, 1] as const) {
    routeFaces(ctx, r.branch, side, 6, r.length - 8, [
      { y0: -1.2, y1: 4.4, out: -0.14, layer: L.corrugated, paints: ['brick', 'slate', 'olive'] },
      // the open side of the deck above: rows of parked cars behind a parapet, as the atlas's car windows
      { y0: 4.4, y1: 5.6, out: -0.2, layer: L.hazard, paints: ['concrete'] },
      { y0: 5.6, y1: DECK_CEILING_M + 0.4, out: -0.08, layer: L.shutter, paints: ['grey', 'slate', 'concreteWarm'] },
    ], { salt: 'kowloon:secret:garage', step: 8, bay: 16, clearance: 0.2 });
    for (let s = 40 + (side < 0 ? 0 : PILLAR_SPACING_M / 2); s < r.length - 30; s += PILLAR_SPACING_M) {
      const f = edgeFrame(ctx, r.branch, s, side, 0.12);
      if (main.inside(f.x, f.y, f.z, 1.5)) continue;
      draw.box(L.plain, 'concreteWarm', f.x, f.y + 4.4, f.z, 1.3, 10.4, 1.3, f.yaw);
      draw.box(L.hazard, 'concrete', f.x, f.y + 1.3, f.z, 1.36, 1.4, 1.36, f.yaw);
      slab(kit.emissive(PAL.amber, FLOOR.railIntensity, f.x, f.z), f.x, f.y + 2.6, f.z, 1.46, 0.22, 1.46, f.yaw);
    }
  }
  const rnd = ctx.rng('kowloon:secret:deckcars');
  for (let s = 30, k = 0; s < r.length - 30; s += 12, k++) {
    const mid = frameAt(ctx, r.branch, s + 6, 0, DECK_CEILING_M);
    if (main.inside(mid.x, mid.y - 8, mid.z, mid.halfWidth + 2, 40)) continue;
    const a = wallAt(ctx, r.branch, s, -1, 1.4, DECK_CEILING_M); const b = wallAt(ctx, r.branch, s, 1, 1.4, DECK_CEILING_M);
    draw.beam(L.plain, 'concrete', a[0], a[1], a[2], b[0], b[1], b[2], 0.8, 0.9);
    const c = wallAt(ctx, r.branch, s + 12, -1, 1.4, DECK_CEILING_M); const d = wallAt(ctx, r.branch, s + 12, 1, 1.4, DECK_CEILING_M);
    // every fourth bay of the ceiling is open to the storm
    if (k % 4 !== 3) {
      const up = (p: readonly [number, number, number]): [number, number, number] => [p[0], p[1] + 0.5, p[2]];
      draw.quad(L.plain, 'concrete', up(a), up(b), up(c), up(d), [0, -1, 0], [0, s, mid.halfWidth * 2 + 3, s + 12]);
      draw.quad(L.roof, 'wet', [a[0], a[1] + 1.0, a[2]], [b[0], b[1] + 1.0, b[2]], [c[0], c[1] + 1.0, c[2]], [d[0], d[1] + 1.0, d[2]], [0, 1, 0], [0, s, mid.halfWidth * 2 + 3, s + 12]);
    }
    for (const u of [-0.45, 0.45]) {
      const p = frameAt(ctx, r.branch, s + 6, u * mid.halfWidth, DECK_CEILING_M - 0.1);
      draw.box(L.plain, 'steel', p.x, p.y + 0.12, p.z, 0.5, 0.2, 4.6, p.yaw);
      leanAt(kit.emissive(PAL.ice, FLOOR.railIntensity, p.x, p.z), p.x, p.y - 0.02, p.z, 0.34, 0.1, 4.2, p.yaw);
    }
    if (rich || k % 2 === 0) {
      const side: -1 | 1 = rnd() < 0.5 ? -1 : 1;
      const p = wallAt(ctx, r.branch, s + 2 + rnd() * 8, side, 0.55, -0.55 - rnd() * 0.4);
      const f = frameAt(ctx, r.branch, s + 6);
      if (!main.inside(p[0], p[1] + 1, p[2], 2) && rnd() < 0.75) car(draw, glow, frame(p[0], p[1], p[2], f.yaw + (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.24), (['yellow', 'white', 'red', 'blue', 'silver'] as const)[Math.floor(rnd() * 5)]!, rnd() < 0.3);
    }
  }
};
