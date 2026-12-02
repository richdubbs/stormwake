/**
 * THE CONTAINER HARBOR and the CAPSIZED FREIGHTER (main loop s 3266 to 4151): container stacks along the walls (relief on the wall
 * plane), the freighter lying on its side along the left of the Freighter Deck, its flank a lit deck of hatches, cranes and
 * portholes, its bridge block at the near end with navigation lights and a searchlight, hazard-striped walls and chevron boards
 * before the lip, a gantry with a pulsing strip over the lip, and a row of marker lamps along the quay of the landing basin.
 *
 * The barge ramp itself, the jets and the spray curtain are the shared gameplay objects (../dynamic); this module is the art
 * around them: it never stands inside the channel.
 */
import type { SceneryModule } from '../kit/types';
import { KOW_PATTERNS, KOW_RATES } from './patterns';
import { PAL, box, clearOf, dressable, edgeAt, lean, panel, pointAt, quad, spanBeam, type EdgePoint } from './kit';

/** Walls of containers: the harbor and the approach to the freighter. */
export const CONTAINER_RANGE = [3266, 3745] as const;
/** The freighter lies along these distances (the course runs straight there). */
export const FREIGHTER = { s0: 3560, s1: 3860, length: 300 } as const;

export const buildKowloonHarbor: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const clear = clearOf(ctx);
  const e = {} as EdgePoint;
  const rng = ctx.rng('kowloon:harbor');
  const kinds = ['rustSteel', 'paintedSteel', 'terracotta', 'canvasCyan', 'paintedSteel'] as const;
  const beacon = ctx.fx.pulseStrip(PAL.amber, KOW_RATES.beaconBlinkHz, 3.4);

  // ── container stacks on the walls ──
  const LEN = KOW_PATTERNS.containers.periodM;
  for (const side of [-1, 1] as const) {
    for (let s = CONTAINER_RANGE[0] + 4; s < CONTAINER_RANGE[1]; s += LEN + 0.3) {
      edgeAt(spline, s, side, -0.55, e);
      if (e.wall === 'soft' || !dressable(ctx, s, side, true) || clear.blocked(e.x, e.y + 2, e.z, 0.1, s)) continue;
      const crest = e.cy + 14; // stacks rise to about 14 m over the channel
      const height = Math.max(2, Math.min(4, Math.floor((Math.min(crest, e.water + 11) - e.water) / 2.6)));
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      const h = Math.max(1, Math.floor(height * (0.6 + rng() * 0.5)));
      for (let k = 0; k < h; k++) {
        const kind = lean(ctx, kinds[(Math.floor(s / LEN) + k * 2 + (side > 0 ? 1 : 0)) % kinds.length]!);
        box(kit.surface(kind, e.x, e.z), e.x, e.water + 0.4 + 1.3 + k * 2.64, e.z, 1.0, 2.6, LEN, e.yaw);
        // ribs
        if (k === h - 1 && rng() < 0.5) kit.emissive(PAL.amber, 2.6, e.x, e.z).boxAt(e.x + fx * 0.52 + tx * (LEN / 2 - 0.5), e.water + 1.7 + k * 2.64, e.z + fz * 0.52 + tz * (LEN / 2 - 0.5), 0.1, 0.5, 0.1, e.yaw);
      }
      if (rng() < 0.3) {
        // a warning beacon on the top of a stack: a slow amber pulse
        const top = e.water + 0.4 + h * 2.64 + 0.3;
        box(kit.custom(beacon, e.x, e.z), e.x + fx * 0.35, top, e.z + fz * 0.35, 0.5, 0.4, 0.5, e.yaw);
      }
    }
  }

  // ── the capsized freighter along the left of the deck jump ──
  {
    const mid = pointAt(spline, (FREIGHTER.s0 + FREIGHTER.s1) / 2, 0, 0);
    const m0 = edgeAt(spline, (FREIGHTER.s0 + FREIGHTER.s1) / 2, -1, 0, {} as EdgePoint);
    const yaw = m0.yaw;
    const fx = Math.cos(yaw); const fz = -Math.sin(yaw); // left wall toward the channel: +right
    const tx = -Math.sin(yaw); const tz = -Math.cos(yaw);
    const off = m0.hw + 30; // the hull's near flank stands 30 m behind the left wall (over the quay)
    const cx = mid.x - fx * off; const cz = mid.z - fz * off;
    const base = m0.water - 12;
    const hullH = 62; const beam = 44;
    box(kit.surface('rustSteel', cx, cz), cx, base + hullH / 2, cz, beam, hullH, FREIGHTER.length, yaw);
    // the flank toward the channel: a deck of hatch covers, portholes and cranes
    const flankX = cx + fx * (beam / 2 + 0.2); const flankZ = cz + fz * (beam / 2 + 0.2);
    for (let a = -FREIGHTER.length / 2 + 8; a < FREIGHTER.length / 2 - 20; a += 38) {
      const hx = flankX + tx * (a + 14); const hz = flankZ + tz * (a + 14);
      box(kit.surface('paintedSteel', hx, hz), hx + fx * 1.2, base + 20, hz + fz * 1.2, 2.4, 14, 28, yaw);
      box(kit.surface('rustSteel', hx, hz, false), hx + fx * 2.6, base + 20, hz + fz * 2.6, 0.5, 1.2, 28, yaw);
      // hatch coaming lights, a lit band
      kit.emissive(PAL.amber, 1.8, hx, hz).boxAt(hx + fx * 2.5, base + 14, hz + fz * 2.5, 0.2, 0.2, 24, yaw);
    }
    // rows of portholes (single quads), lit
    for (let a = -FREIGHTER.length / 2 + 6; a < FREIGHTER.length / 2 - 6; a += 6.5) {
      const hx = flankX + tx * a; const hz = flankZ + tz * a;
      if (rng() < 0.7) panel(kit.emissive(rng() < 0.7 ? PAL.sodium : PAL.cyan, 1.5, hx, hz), hx + fx * 0.05, base + 36 + (rng() < 0.4 ? 4 : 0), hz + fz * 0.05, tx, tz, 1.6, 1.0, fx, fz);
    }
    // deck cranes pointing out at the channel
    for (let a = -FREIGHTER.length / 2 + 40; a < FREIGHTER.length / 2 - 40; a += 88) {
      const hx = flankX + tx * a; const hz = flankZ + tz * a;
      kit.surface('paintedSteel', hx, hz).cylAt(hx + fx * 3, base + 18, hz + fz * 3, 1.0, 1.4, 18, 6, 'both');
      box(kit.surface('paintedSteel', hx, hz), hx + fx * 15, base + 40, hz + fz * 15, 32, 1.4, 1.4, yaw, 0, 0);
      box(kit.emissive(PAL.red, 2.6, hx, hz), hx + fx * 30, base + 40, hz + fz * 30, 0.5, 0.5, 0.5, yaw);
    }
    // the bridge block at the near (south-west in the heading) end: five decks of lit windows, funnel and a searchlight
    const bx = cx + tx * (FREIGHTER.length / 2 - 18); const bz = cz + tz * (FREIGHTER.length / 2 - 18);
    const bxb = bx + fx * 0; const bzb = bz + fz * 0;
    box(kit.surface('paintedSteel', bxb, bzb), bxb, base + hullH + 12, bzb, 30, 24, 26, yaw);
    box(kit.surface('terracotta', bxb, bzb), bxb + fx * 8, base + hullH + 34, bzb + fz * 8, 18, 20, 18, yaw);
    kit.surface('terracotta', bxb, bzb).cylAt(bxb - fx * 6, base + hullH + 20, bzb - fz * 6, 4.2, 3.0, 24, 10, 'both');
    for (let d = 0; d < 6; d++) {
      for (let k = 0; k < 6; k++) {
        const wx = bxb + fx * 15.1 + tx * (k - 2.5) * 4.2; const wz = bzb + fz * 15.1 + tz * (k - 2.5) * 4.2;
        if (rng() < 0.75) panel(kit.emissive(rng() < 0.8 ? PAL.sodium : PAL.cyan, 1.6, wx, wz), wx, base + hullH + 3 + d * 3.6, wz, tx, tz, 2.4, 1.5, fx, fz);
      }
    }
    // navigation lights: green on one end, red on the other, and a white masthead
    kit.emissive(PAL.green, 3.4, bxb, bzb).sphereAt(bxb + fx * 8 + tx * 9, base + hullH + 45, bzb + fz * 8 + tz * 9, 0.6, 0.6, 0.6, 6, 4);
    kit.emissive(PAL.red, 3.4, bxb, bzb).sphereAt(bxb + fx * 8 - tx * 9, base + hullH + 45, bzb + fz * 8 - tz * 9, 0.6, 0.6, 0.6, 6, 4);
    ctx.lights.add({ x: bxb + fx * 12, y: base + hullH + 44, z: bzb + fz * 12, color: '#ffe6c4', intensity: 1500, distance: 90, volumetric: 0.9 });
  }

  // ── the lip: hazard stripes, chevron boards and a gantry over the ramp ──
  for (const side of [-1, 1] as const) {
    for (let s = 3590; s < 3696; s += 6) {
      edgeAt(spline, s, side, -0.35, e);
      if (!dressable(ctx, s, side, true)) continue;
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      // diagonal hazard stripes: amber parallelograms on the wall base
      const b = kit.emissive(PAL.amber, 2.4, e.x, e.z);
      quad(b, [e.x - tx * 2, e.water + 0.7, e.z - tz * 2], [e.x, e.water + 0.7, e.z], [e.x - tx * 1, e.water + 2.5, e.z - tz * 1], [e.x + tx * 1, e.water + 2.5, e.z + tz * 1], [fx, 0, fz]);
    }
  }
  const lipStrip = ctx.fx.pulseStrip(PAL.pink, KOW_RATES.gantryChaseHz, 3.4);
  spanBeam(ctx, 3689, { height: 17, strip: lipStrip, line: PAL.amber });
  spanBeam(ctx, 3640, { height: 16, strip: lipStrip, line: PAL.cyan });
};
