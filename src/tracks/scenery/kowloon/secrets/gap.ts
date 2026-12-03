/**
 * ROUTE 5, THE MONORAIL COLLAPSE GAP (secret id 'monorail-gap', hiding 'event', entry 'level', lap 3 only): in the monorail canal
 * (main s 4629-4901) a service bay is sealed into the left wall until the last lap's collapse (the catastrophe `monorailCollapse`,
 * main s 4440 trigger, the span falls at 4755). When it has landed the wall opens: the route climbs through the breach onto what
 * is left of the viaduct, runs along its broken girders (a railcar to launch off, a gold core, a jet) and drops back to the canal.
 *
 * THE CLUE (named `kowloon-clue-gapbreach:*`, readable from the canal 100 m before the bay, on every lap): a sealed SERVICE BAY
 * in the left wall, a slatted steel roller shutter with a narrow hazard stripe at its foot and head, in a steel frame lit by a row
 * of small AMBER LAMPS along the header (one every 4.4 m: the registered `breachLamps` pattern) with TORN CABLE ENDS hanging from
 * it. The shutter is drawn until the collapse has landed (world.catastrophes[i].phase 2) and gone after it; the frame and its
 * lamps stay, now around an opening with torn concrete at its jambs and lit rubble at its foot.
 *
 * THE BROKEN VIADUCT: leaning girders reaching in over the route well above a boat, broken deck slabs overhead with bent steel,
 * an amber hazard lamp on each, walls of the old service galleries on both banks, and the route's rails and lamps (rails.ts).
 */
import type { SceneryModule } from '../../kit/types';
import { leanAt, L, staticDraw } from '../city/draw';
import { FLOOR, PAL, SECRET_PATTERNS } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, openingOnWall, slab, wallAt } from './kit';
import { routeFaces } from './walls';

export const SEAL_HEIGHT_M = 8;
export const GIRDER_SPACING_M = 30;
/** The catastrophe that opens the route (main s 4440, lap 3). */
export const GAP_CATASTROPHE_ID = 'monorailCollapse';

export const buildGap: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'monorail-gap');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const draw = staticDraw(ctx);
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
    const P = (s: number, dy: number, in_ = 0): [number, number, number] => { const f = frameAt(ctx, 0, s, wallU(s) - side * in_, dy); return [f.x, f.y, f.z]; };
    // the roller shutter, flush with the wall: slats, a guide at each end, hazard stripes at head and foot. It goes with the collapse
    const seal = clue.textured('seal');
    const n = Math.max(3, Math.round((s1 - s0) / 4));
    const [nx, nz] = [-side * m.rx, -side * m.rz];
    for (let i = 0; i < n; i++) {
      const p = s0 + ((s1 - s0) * i) / n; const q = s0 + ((s1 - s0) * (i + 1)) / n;
      seal.quad(L.shutter, 'steel', P(p, -0.4), P(q, -0.4), P(p, SEAL_HEIGHT_M), P(q, SEAL_HEIGHT_M), [nx, 0, nz], [p, 0, q, SEAL_HEIGHT_M + 0.4]);
      seal.quad(L.hazard, 'concrete', P(p, 0.55, 0.05), P(q, 0.55, 0.05), P(p, 1.15, 0.05), P(q, 1.15, 0.05), [nx, 0, nz], [p, 0, q, 0.6]);
      seal.quad(L.hazard, 'concrete', P(p, SEAL_HEIGHT_M - 0.5, 0.05), P(q, SEAL_HEIGHT_M - 0.5, 0.05), P(p, SEAL_HEIGHT_M, 0.05), P(q, SEAL_HEIGHT_M, 0.05), [nx, 0, nz], [p, 0, q, 0.5]);
    }
    // the steel frame: two uprights and a header, a thin amber line inside it and a row of lamps along its top
    const steel = clue.textured('steelframe');
    const frame = clue.lit('frame', PAL.amber, FLOOR.lampIntensity - 0.6);
    for (const [p, inner] of [[a, 1], [b, -1]] as const) {
      steel.box(L.plain, 'steel', p.x, p.y + SEAL_HEIGHT_M / 2 + 0.5, p.z, 0.9, SEAL_HEIGHT_M + 1.8, 1.3, p.yaw);
      slab(frame, p.x - Math.sin(p.yaw) * inner * 0.72 - side * p.rx * 0.34, p.y + 0.4, p.z - Math.cos(p.yaw) * inner * 0.72 - side * p.rz * 0.34, 0.12, SEAL_HEIGHT_M - 0.4, 0.12, p.yaw);
    }
    const h0 = P(s0, SEAL_HEIGHT_M + 0.7); const h1 = P(s1, SEAL_HEIGHT_M + 0.7);
    steel.beam(L.corrugated, 'rust', h0[0], h0[1], h0[2], h1[0], h1[1], h1[2], 1.1, 1.2);
    const g0 = P(s0, SEAL_HEIGHT_M + 0.08, 0.5); const g1 = P(s1, SEAL_HEIGHT_M + 0.08, 0.5);
    bar(frame, g0[0], g0[1], g0[2], g1[0], g1[1], g1[2], 0.1, 0.14);
    const lamps = clue.lit('lamps', PAL.amber, FLOOR.lampIntensity + 0.4);
    const lampStep = SECRET_PATTERNS.breachLamps.periodM;
    for (let i = 0; (i + 0.5) * lampStep < s1 - s0; i++) {
      const f = frameAt(ctx, 0, s0 + (i + 0.5) * lampStep, wallU(s0) - side * 0.7, SEAL_HEIGHT_M + 1.6);
      lamps.boxAt(f.x, f.y, f.z, 0.45, 0.4, 0.45, f.yaw);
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
        const seal2 = meshes.get('seal');
        if (seal2 && seal2.visible === landed) seal2.visible = !landed;
      },
    });
    // torn concrete round the opening (the shutter hides it until it goes). Every piece is joined to the frame: the jambs are left
    // as ragged stubs growing out of the uprights course by course, and shards hang point-down out of the header with bars
    // trailing from some of them. Nothing floats.
    const tear = ctx.rng('kowloon:secret:tear');
    for (const [end, dir] of [[s0, 1], [s1, -1]] as const) {
      for (let k = 0; k < 10; k++) {
        const y = -0.4 + k * 0.86;
        const reach = 0.25 + tear() * (y > SEAL_HEIGHT_M - 2.6 ? 1.5 : 0.8);
        const s = end + dir * (0.35 + reach / 2);
        const p = P(s, y + 0.45, -0.12 - tear() * 0.3);
        draw.box(L.plain, k % 2 ? 'concrete' : 'concreteWarm', p[0], p[1], p[2], 0.75, 0.92, reach + 0.35, frameAt(ctx, 0, s).yaw, 0, (tear() - 0.5) * 0.1);
        if (k % 3 === 1) { const a = P(s + dir * (reach / 2), y + 0.5, -0.1); const b = P(s + dir * (reach / 2 + 0.5 + tear() * 0.6), y + 0.1 - tear() * 0.5, 0.05); draw.beam(L.plain, 'rust', a[0], a[1], a[2], b[0], b[1], b[2], 0.09); }
      }
    }
    for (let k = 0; k < 8; k++) {
      const s = s0 + 1.3 + ((s1 - s0 - 2.6) * (k + 0.5)) / 8 + (tear() - 0.5) * 0.9;
      const h = 0.45 + tear() * 0.8;
      const p = P(s, SEAL_HEIGHT_M + 0.22 - h, -0.15);
      draw.cyl(L.plain, k % 2 ? 'concrete' : 'concreteWarm', p[0], p[1], p[2], 0.07, 0.4 + tear() * 0.3, h, 5, 'none');
      if (k % 2 === 0) { const b = P(s + (tear() - 0.5) * 1.1, SEAL_HEIGHT_M - h - 0.4 - tear() * 0.8, -0.05); draw.beam(L.plain, 'rust', p[0], p[1] + 0.25, p[2], b[0], b[1], b[2], 0.09); }
    }
    ctx.lights.add({ x: m.x + m.rx * -side * 6, y: m.y + 6.5, z: m.z + m.rz * -side * 6, color: '#ffc27a', intensity: FLOOR.lightCandela, distance: 34 });
    // the service block that stands over the bay: two floors of windows carried across the opening on a plate girder, so that the
    // frame belongs to a building instead of standing against the sky (only where it clears the climbing route by a good margin)
    const base = SEAL_HEIGHT_M + 2.1;
    const routeUnder = (x: number, z: number, y: number): boolean => ctx.spline.samples(r.branch).some((q) => {
      const dx = x - q.x; const dz = z - q.z;
      return Math.abs(dz * q.rx - dx * q.rz) < 3.2 && Math.abs(dx * q.rx + dz * q.rz) < q.w + 0.5 && q.y + 7 > y;
    });
    const count = Math.max(2, Math.round((s1 - s0 + 3) / 4.4));
    for (let i = 0; i < count; i++) {
      const p = s0 - 1.5 + ((s1 - s0 + 3) * i) / count; const q = s0 - 1.5 + ((s1 - s0 + 3) * (i + 1)) / count;
      const mid = P((p + q) / 2, base, -1.6);
      if (routeUnder(mid[0], mid[2], mid[1]) || routeUnder(P((p + q) / 2, base, 0)[0], P((p + q) / 2, base, 0)[2], mid[1])) continue;
      const front: [number, number, number] = [nx, 0, nz];
      const top = 6.4 + (i % 3 === 1 ? 1.6 : 0);
      draw.quad(L.corrugated, 'rust', P(p, base - 0.9, -0.05), P(q, base - 0.9, -0.05), P(p, base + 0.2, -0.05), P(q, base + 0.2, -0.05), front, [p, 0, q, 1.1]);
      draw.quad(L.tenementB, i % 2 ? 'teal' : 'rose', P(p, base + 0.2, -0.2), P(q, base + 0.2, -0.2), P(p, base + top, -0.2), P(q, base + top, -0.2), front, [p, 0, q, top - 0.2]);
      for (const y of [base + 0.2, base + 3.4, base + top]) draw.quad(L.plain, 'concrete', P(p, y - 0.18, 0.2), P(q, y - 0.18, 0.2), P(p, y + 0.12, 0.2), P(q, y + 0.12, 0.2), front, [p, 0, q, 0.3]);
      draw.quad(L.plain, 'concrete', P(p, base - 0.9, -0.05), P(q, base - 0.9, -0.05), P(p, base - 0.9, -3), P(q, base - 0.9, -3), [0, -1, 0], [p, 0, q, 3]);
      draw.quad(L.tenement, 'slate', P(p, base - 0.9, -3), P(q, base - 0.9, -3), P(p, base + top, -3), P(q, base + top, -3), [-nx, 0, -nz], [p, 0, q, top + 0.9]);
      draw.quad(L.roof, 'wet', P(p, base + top, -0.2), P(q, base + top, -0.2), P(p, base + top, -3), P(q, base + top, -3), [0, 1, 0], [p, 0, q, 2.8]);
    }
  }

  // ───────────── THE BROKEN VIADUCT: gallery walls, girders reaching in overhead, broken deck slabs ─────────────
  for (const side of [-1, 1] as const) {
    routeFaces(ctx, r.branch, side, 24, r.length - 6, [
      { y0: -1.2, y1: 3.6, out: -0.14, layer: L.corrugated, paints: ['rust', 'slate'] },
      { y0: 3.6, y1: 9.8, out: -0.08, layer: L.tenement, paints: ['olive', 'concreteWarm', 'slate'] },
    ], { salt: 'kowloon:secret:gapwalls', step: 7, bay: 14 });
  }
  const rnd = ctx.rng('kowloon:secret:girders');
  for (const side of [-1, 1] as const) {
    for (let s = 30 + (side < 0 ? 0 : GIRDER_SPACING_M / 2); s < r.length - 24; s += GIRDER_SPACING_M) {
      const foot = edgeFrame(ctx, r.branch, s, side, 1.0, 1.5);
      const mid = frameAt(ctx, r.branch, s + 5, 0, 0);
      if (main.inside(foot.x, foot.y, foot.z, 1.5) || main.inside(mid.x, mid.y, mid.z, mid.halfWidth + 2, 40)) continue;
      // the girder rakes up and in from the bank, ending high over the water
      const top = frameAt(ctx, r.branch, s + 7, -side * mid.halfWidth * (0.05 + rnd() * 0.3), 9.4 + rnd() * 1.8);
      // it stands up the bank first and only rakes in well over a boat's head
      const knee = edgeFrame(ctx, r.branch, s + 1.5, side, 0.3, 6.4);
      draw.beam(L.hull, 'rust', foot.x, foot.y - 2.5, foot.z, knee.x, knee.y, knee.z, 1.1, 1.3);
      draw.beam(L.hull, 'rust', knee.x, knee.y, knee.z, top.x, top.y, top.z, 0.9, 1.3);
      draw.beam(L.hazard, 'concrete', (knee.x + top.x) / 2, (knee.y + top.y) / 2, (knee.z + top.z) / 2, top.x, top.y, top.z, 0.96, 0.4);
      leanAt(kit.emissive(PAL.amber, FLOOR.lampIntensity, top.x, top.z), top.x, top.y - 0.8, top.z, 0.6, 0.5, 0.6, top.yaw);
      // a length of broken deck still on its crosshead: the pier stands on the bank, the crosshead cantilevers in from it with
      // a raking strut under it, and the deck sits on the crosshead with what is left of its parapet and rail
      const half = mid.halfWidth;
      const sag = 0.05 + rnd() * 0.06;
      /** A point of this bay: a = share of the half width out from the middle toward this bank. */
      const at = (ds: number, a: number, h: number): [number, number, number] => { const f = frameAt(ctx, r.branch, s + ds, side * half * a, h); return [f.x, f.y, f.z]; };
      /** The deck's underside there: it droops toward its broken inner end. */
      const under = (a: number): number => 9.75 - sag * half * Math.max(0, 1.04 - a);
      const beam = (layer: (typeof L)[keyof typeof L], paint: 'concrete' | 'concreteWarm' | 'rust' | 'steel' | 'asphalt', a: [number, number, number], b: [number, number, number], w: number, h: number): void => draw.beam(layer, paint, a[0], a[1], a[2], b[0], b[1], b[2], w, h);
      const pierA = 1.09;
      beam(L.plain, 'concreteWarm', at(11, pierA, -3.5), at(11, pierA, under(1.04) + 0.3), 1.7, 1.7);
      beam(L.hazard, 'concrete', at(11, pierA, 0.2), at(11, pierA, 1.5), 1.82, 1.82);
      beam(L.plain, 'concrete', at(11, pierA, under(1.04) - 0.15), at(11, 0.2, under(0.2) - 0.45), 1.5, 0.95);
      beam(L.plain, 'steel', at(11, 1.06, 6.9), at(11, 0.55, under(0.55) - 0.85), 0.5, 0.6);
      for (const ds of [7.4, 10.1, 12.8, 14.6]) {
        const wide = ds > 14 ? 0.34 + rnd() * 0.2 : 0.14 + rnd() * 0.12; // the broken edge steps in and out
        beam(L.deck, 'asphalt', at(ds, 1.06, under(1.06) + 0.26), at(ds, wide, under(wide) + 0.26), ds > 14 ? 0.95 : 2.75, 0.5);
        // rebar torn out of the broken end
        for (let i = 0; i < 2; i++) beam(L.plain, 'rust', at(ds + (i - 0.5) * 0.8, wide + 0.01, under(wide) + 0.2), at(ds + (i - 0.5) * 1.1, wide - 0.07 - rnd() * 0.05, under(wide) - 0.4 - rnd() * 0.8), 0.09, 0.09);
      }
      // longitudinal stringers under the deck, resting on the crosshead
      for (const a of [0.45, 0.85]) beam(L.hull, 'rust', at(6.6, a, under(a) - 0.12), at(14.9, a, under(a) - 0.12), 0.34, 0.34);
      // the parapet along the bank edge, the rail posts left on the front edge, and the lit soffit strip
      beam(L.plain, 'concrete', at(6.2, 1.03, under(1.03) + 0.95), at(15, 1.03, under(1.03) + 0.95), 0.4, 0.9);
      for (let i = 0; i < 4; i++) { const a = 0.95 - i * 0.19; beam(L.plain, 'steel', at(6.4, a, under(a) + 0.4), at(6.4 - rnd() * 0.4, a - rnd() * 0.05, under(a) + 1.5 - rnd() * 0.5), 0.12, 0.12); }
      const l0 = at(11, 0.96, under(0.96) - 0.72); const l1 = at(11, 0.3, under(0.3) - 0.98);
      bar(kit.emissive(PAL.cyan, FLOOR.railIntensity, l0[0], l0[2]), l0[0], l0[1], l0[2], l1[0], l1[1], l1[2], 0.1, 0.14);
      for (let i = 0; i < 5; i++) {
        const a = 0.2 + rnd() * 0.8;
        beam(L.plain, 'rust', at(14.9, a, under(a) + 0.15), at(15.7 + rnd(), a - 0.06 + rnd() * 0.12, under(a) - 0.9 - rnd() * 1.1), 0.09, 0.09);
      }
      const rub = wallAt(ctx, r.branch, s + 9, side, 0.25, 0);
      for (let i = 0; i < 4; i++) draw.box(L.plain, i % 2 ? 'concrete' : 'concreteWarm', rub[0] + (rnd() - 0.5) * 1.4, rub[1] + rnd() * 0.9 - 0.3, rub[2] + (rnd() - 0.5) * 1.4, 0.6 + rnd(), 0.5 + rnd() * 0.8, 0.6 + rnd(), rnd() * 3, rnd() - 0.5, rnd() - 0.5);
    }
  }
};
