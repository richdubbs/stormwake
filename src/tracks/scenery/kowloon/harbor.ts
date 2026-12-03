/**
 * THE CONTAINER HARBOUR (main loop s 3266 to 3745): quays stacked with corrugated containers, doors and castings and all, offset
 * and gapped the way real stacks stand; a second, taller rank behind them under rubber-tyred gantries; warehouses with lit windows
 * and numbered ends on the land beyond; and quay floodlight masts whose pools make the water and the steel readable at night. On
 * the left of the Freighter Deck the quay drops to the flooded dock where the capsized ship lies (./freighter).
 *
 * The barge ramp, the jets and the ballast main over the channel are other modules'; nothing here stands inside the channel (the
 * first rank is relief of at most 0.8 m on the wall plane).
 */
import * as THREE from 'three/webgpu';
import { aimSpot, type SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { KOW_PATTERNS, KOW_RATES } from './patterns';
import { Headroom, PAL, box, clearOf, crestAt, dressable, edgeAt, pointAt, spanBeam, type EdgePoint } from './kit';
import { ball, leanAt, L, staticDraw } from './city/draw';
import { CONTAINER, CONTAINER_PAINTS, car, container, frame, lampMast, railing, truss, type Glow } from './city/models';
import { NEON_PAINTS } from './blocks';

/** Walls of containers: the harbour and the approach to the freighter. */
export const CONTAINER_RANGE = [3266, 3745] as const;
/** The stretch of the left bank that is the freighter's open dock. */
export const DOCK = [3546, 3758] as const;

const ep = (): EdgePoint => ({} as EdgePoint);

export const buildKowloonHarbor: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const clear = clearOf(ctx);
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => kit.emissive(color, intensity, x, z);
  const rng = ctx.rng('kowloon:harbor');
  const beacon = ctx.fx.pulseStrip(PAL.amber, KOW_RATES.beaconBlinkHz, 3.4);
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const sample = createTrackSample();
  const docked = (s: number, side: -1 | 1): boolean => side < 0 && s > DOCK[0] && s < DOCK[1];
  const head = Headroom.of(ctx);
  /** Whether a container at (x, z) lying along (tx, tz) would stand in another channel (a hidden route behind the quay). */
  const inLane = (x: number, z: number, tx: number, tz: number, water: number): boolean => [-6.2, -3, 0, 3, 6.2].some((k) => [-1.3, 0, 1.3].some((j) => head.ceiling(x + tx * k - tz * j, z + tz * k + tx * j, water - 2, 1.4) < water + 12));

  // ── the first rank on the quay edge, the second rank behind it ──
  const LEN = KOW_PATTERNS.containers.periodM;
  for (const side of [-1, 1] as const) {
    for (let s = CONTAINER_RANGE[0] + 6; s < CONTAINER_RANGE[1] - 4; s += LEN + 0.45) {
      if (docked(s, side) || docked(s + 5, side) || docked(s - 5, side)) continue;
      const e = edgeAt(spline, s, side, 0.64, ep());
      if (e.wall === 'soft' || ![s - 5, s, s + 5].every((q) => dressable(ctx, q, side, true)) || clear.blocked(e.x, e.y + 2, e.z, 0.1, s)) continue;
      if (inLane(e.x, e.z, -Math.sin(e.yaw), -Math.cos(e.yaw), e.water)) continue;
      const crest = crestAt(s);
      const high = Math.max(2, Math.ceil((crest - e.water + 1.2) / CONTAINER.h) + (rng() < 0.4 ? 1 : 0) - (rng() < 0.16 ? 2 : 0));
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      const rx = Math.cos(e.yaw); const rz = -Math.sin(e.yaw);
      for (let k = 0; k < high; k++) {
        const paint = CONTAINER_PAINTS[(Math.floor(s / LEN) * 3 + k * 7 + (side > 0 ? 4 : 0) + Math.floor(rng() * 3)) % CONTAINER_PAINTS.length]!;
        const off = (rng() - 0.5) * 0.34; const along = (rng() - 0.5) * 0.4;
        const y = e.water - 0.9 + k * (CONTAINER.h + 0.06);
        if (k > 2 && rng() < 0.12) {
          // two short boxes end to end with a dark gap between
          for (const h of [-1, 1]) container(draw, frame(e.x + rx * off + tx * (h * 3.2 + along), y, e.z + rz * off + tz * (h * 3.2 + along), e.yaw), paint, 5.9, rng() * 9);
        } else container(draw, frame(e.x + rx * off + tx * along, y, e.z + rz * off + tz * along, e.yaw), paint, LEN - 0.2, rng() * 9);
        // a marker lamp on the corner casting of some boxes: the stacks read as stacks in the dark
        if (rng() < (rich ? 0.2 : 0.1)) leanAt(glow(PAL.amber, 2.4, e.x, e.z), e.x - side * rx * (1.27 - Math.abs(off)) + tx * (LEN / 2 - 0.4), y + CONTAINER.h - 0.3, e.z - side * rz * (1.27 - Math.abs(off)) + tz * (LEN / 2 - 0.4), 0.1, 0.18, 0.3, e.yaw);
      }
      if (rng() < 0.26) box(kit.custom(beacon, e.x, e.z), e.x, e.water - 0.9 + high * (CONTAINER.h + 0.06) + 0.25, e.z, 0.45, 0.35, 0.45, e.yaw);
      // the second rank: set back, taller, ragged
      if (rich) {
        const back = edgeAt(spline, s + 3, side, 3.9 + rng() * 0.6, ep());
        const h2 = high + Math.floor(rng() * 4) - 1;
        if (!clear.blocked(back.x, back.y + 2, back.z, 1, s) && !inLane(back.x, back.z, -Math.sin(back.yaw), -Math.cos(back.yaw), back.water)) for (let k = Math.max(0, high - 2); k < h2; k++) container(draw, frame(back.x, back.water - 0.9 + k * (CONTAINER.h + 0.06), back.z, back.yaw + (rng() - 0.5) * 0.05), CONTAINER_PAINTS[Math.floor(rng() * 10)]!, LEN - 0.4, rng() * 9);
      }
    }
    // a lit rubbing strake and tyre fenders along the quay foot
    for (let s = CONTAINER_RANGE[0] + 8; s < 3692; s += 8.5) {
      if (docked(s, side)) continue;
      const e = edgeAt(spline, s, side, -0.62, ep());
      if (e.wall === 'soft' || !dressable(ctx, s, side, true)) continue;
      if (head.ceiling(e.x, e.z, e.water - 2, 0.5, 0) < e.water + 6) continue;
      draw.box(L.plain, 'black', e.x, e.water + 0.7, e.z, 0.24, 0.9, 1.4, e.yaw);
    }
  }

  // ── gantries over the second rank, warehouses and lamp masts on the land ──
  const r = ctx.rng('kowloon:quayland');
  for (let s = 3290, k = 0; s < 3740; s += 37, k++) {
    for (const side of [-1, 1] as const) {
      if (docked(s, side) || (side < 0 && s > 3300 && s < 3480)) continue;
      const q = s + (side > 0 ? 18 : 0);
      if (!dressable(ctx, q, side, true)) continue;
      // a floodlight mast on the quay, its pool laid across the channel
      const p = edgeAt(spline, q, side, 7.5, ep());
      const g = ctx.ground.heightAt(p.x, p.z);
      const foot = g > -900 ? g : p.water + 8;
      const top = Math.max(foot + 12, crestAt(q) + 12);
      if (clear.blocked(p.x, foot + 3, p.z, 2, q)) continue;
      const rx = -side * Math.cos(p.yaw); const rz = side * Math.sin(p.yaw);
      draw.cyl(L.plain, 'steel', p.x, foot - 1, p.z, 0.45, 0.2, top - foot + 1, 7, 'none');
      draw.box(L.plain, 'black', p.x + rx * 0.7, top, p.z + rz * 0.7, 0.9, 0.9, 3.2, p.yaw);
      for (let h = -1; h <= 1; h++) leanAt(glow(PAL.ice, 4.4, p.x, p.z), p.x + rx * 1.2 - Math.sin(p.yaw) * h, top - 0.1, p.z + rz * 1.2 - Math.cos(p.yaw) * h, 0.16, 0.55, 0.66, p.yaw);
      if (k % 2 === 0) {
        const hit = edgeAt(spline, q + 10, side, -p.hw * 0.7, ep());
        ctx.lights.add({ x: p.x + rx * 1.5, y: top - 0.6, z: p.z + rz * 1.5, color: side < 0 ? '#d4eaff' : '#ffe6c2', intensity: 6200, distance: 100, spot: aimSpot(p.x + rx * 1.5, top - 0.6, p.z + rz * 1.5, hit.x, hit.water, hit.z, 0.74, 0.55), volumetric: 0.45 });
      }
    }
  }
  for (let s = 3286; s < 3740; s += 52) {
    for (const side of [-1, 1] as const) {
      if (docked(s, side) || (side < 0 && s < 3552 && s > 3270) || (side < 0 && s > 3540)) continue;
      spline.sampleAt(0, s, 0, sample);
      const u = side * (sample.halfWidth + 26 + r() * 22);
      const x = sample.cx + sample.rx * u; const z = sample.cz + sample.rz * u;
      const g = ctx.ground.heightAt(x, z);
      if (g < -900 || clear.blocked(x, g + 4, z, 14)) continue;
      const yaw = Math.atan2(-sample.tx, -sample.tz);
      const w = 15 + r() * 8; const len = 34 + r() * 10; const h = 8 + r() * 8;
      const c = Math.cos(yaw); const sn = Math.sin(yaw);
      // walls with windows, a pitched corrugated roof, a numbered gable toward the course
      for (const m of [-1, 1] as const) {
        draw.panel(L.shophouse, r() < 0.5 ? 'brick' : 'concreteWarm', x + c * m * w / 2, g - 1, z - sn * m * w / 2, c * m, -sn * m, len, h, r() * 12, 0);
        draw.panel(L.corrugated, 'slate', x + sn * m * len / 2, g - 1, z + c * m * len / 2, sn * m, c * m, w, h, r() * 4, 0);
        const A = (a: number, b: number, y: number): [number, number, number] => [x + c * a + sn * b, y, z - sn * a + c * b];
        draw.quad(L.corrugated, m > 0 ? 'rust' : 'grey', A(m * (w / 2 + 0.4), len / 2, g - 1 + h), A(m * (w / 2 + 0.4), -len / 2, g - 1 + h), A(0, len / 2, g + 2.4 + h), A(0, -len / 2, g + 2.4 + h), [0, 1, 0], [0, 0, len, w / 2]);
      }
      const nx = -side * sample.rx; const nz = -side * sample.rz;
      const faceC = Math.abs(nx * c - nz * sn) > 0.7;
      const off = faceC ? w / 2 + 0.2 : len / 2 + 0.2;
      const fx = faceC ? c * Math.sign(nx * c - nz * sn) : sn * Math.sign(nx * sn + nz * c); const fz = faceC ? -sn * Math.sign(nx * c - nz * sn) : c * Math.sign(nx * sn + nz * c);
      draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, x + fx * off, g + h - 4.6, z + fz * off, fx, fz, 7.2, 2.4, r() * 4, r() * 4, 1 / 2.4);
      leanAt(glow(PAL.sodium, 2.2, x, z), x + fx * off, g + h - 5.2, z + fz * off, faceC ? 0.2 : 9, 0.24, faceC ? 9 : 0.2, yaw);
      if (rich) car(draw, glow, frame(x + fx * (off + 4), g + 0.1, z + fz * (off + 4), yaw + r() - 0.5), r() < 0.5 ? 'yellow' : 'white', true);
    }
  }
  // two rubber-tyred gantries straddling the second ranks
  for (const [s, side] of [[3318, 1], [3452, 1], [3520, -1], [3610, 1]] as const) {
    if (!dressable(ctx, s, side, true)) continue;
    const a = edgeAt(spline, s, side, 2.4, ep()); const b = edgeAt(spline, s, side, 17, ep());
    const y = crestAt(s) + 13;
    if (clear.blocked(b.x, b.water + 3, b.z, 2, s) || [a, b].some((p) => inLane(p.x, p.z, -Math.sin(p.yaw), -Math.cos(p.yaw), p.water))) continue;
    for (const along of [-5, 5]) {
      const tx = -Math.sin(a.yaw) * along; const tz = -Math.cos(a.yaw) * along;
      for (const p of [a, b]) { draw.box(L.plain, 'craneYellow', p.x + tx, (p.water + 4 + y) / 2, p.z + tz, 0.7, y - p.water - 4, 0.7, p.yaw); draw.box(L.hazard, 'concrete', p.x + tx, p.water + 5, p.z + tz, 1.2, 1.4, 2.2, p.yaw); }
      truss(draw, [a.x + tx, y - 1.6, a.z + tz], [b.x + tx, y - 1.6, b.z + tz], 1.8, 0.8, 6, 'craneYellow', 0.2);
    }
    const cx = (a.x + b.x) / 2; const cz = (a.z + b.z) / 2;
    draw.box(L.corrugated, 'grey', cx, y - 2.6, cz, 2.6, 1.8, 2.6, a.yaw);
    for (const k of [-0.9, 0.9]) draw.box(L.plain, 'black', cx + k, y - 5.4, cz, 0.06, 4, 0.06);
    container(draw, frame(cx, y - 10, cz, a.yaw + 0.25), 'orange', 8, 3);
    leanAt(glow(PAL.sodium, 3.0, cx, cz), cx, y - 3.65, cz, 1.6, 0.2, 1.6, a.yaw);
    ball(glow(PAL.red, 3.4, a.x, a.z), draw.lite, a.x, y + 0.9, a.z, 0.4, 0.4, 0.4, 7, 4);
  }

  // ── the freighter's dock: the quay edge, bollards, a rail and the dark flood below it ──
  for (let s = DOCK[0] + 6; s < DOCK[1] - 10; s += 9) {
    if (!dressable(ctx, s, -1, true)) continue;
    const a = edgeAt(spline, s, -1, 0.5, ep()); const b = edgeAt(spline, s + 9, -1, 0.5, ep());
    if ([a, b].some((p) => head.ceiling(p.x, p.z, p.water - 2, 0.5, 0) < p.water + 6)) continue;
    draw.beam(L.plain, 'concreteWarm', a.x, a.water + 0.7, a.z, b.x, b.water + 0.7, b.z, 1.0, 1.0);
    draw.beam(L.hazard, 'concrete', a.x, a.water + 1.26, a.z, b.x, b.water + 1.26, b.z, 1.04, 0.14);
    draw.cyl(L.plain, 'yellow', a.x, a.water + 1.2, a.z, 0.32, 0.4, 0.8, 8, 'top');
    ball(glow(PAL.cyan, 2.6, a.x, a.z), draw.lite, a.x, a.water + 2.2, a.z, 0.22, 0.22, 0.22, 7, 4);
    if (rich) railing(draw, [[a.x - Math.cos(a.yaw) * 0.8, a.water + 1.1, a.z + Math.sin(a.yaw) * 0.8], [b.x - Math.cos(b.yaw) * 0.8, b.water + 1.1, b.z + Math.sin(b.yaw) * 0.8]], 0.9, 'steel', 0.08);
  }
  for (let s = DOCK[0]; s < DOCK[1]; s += 14) {
    const P = (q: number, out: number): [number, number, number] => { const e = edgeAt(spline, q, -1, out, ep()); return [e.x, Math.min(13, pointAt(spline, q, 0).y - 0.9), e.z]; };
    draw.quad(L.plain, 'black', P(s, 1), P(s + 14.2, 1), P(s, 64), P(s + 14.2, 64), [0, 1, 0], [s, 0, s + 14, 63]);
  }

  // ── the lip: painted chevron boards on the walls with tyre fenders and bollards, and the portals over the ramp ──
  // (a run of bare lit parallelograms read as blank glowing panels: the boards are paint on a dark ground, the lamps sit on the posts)
  const up = new THREE.Vector3(0, 1, 0);
  for (const side of [-1, 1] as const) {
    for (let s = 3590, k = 0; s < 3696; s += 6, k++) {
      const e = edgeAt(spline, s, side, side < 0 ? -0.36 : -0.7, ep());
      if (!dressable(ctx, s, side, true)) continue;
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      /** The point of the board `a` m along the course from its middle, `y` over the water, `out` proud of its plane. */
      const B = (a: number, y: number, out = 0): [number, number, number] => [e.x + tx * a + fx * out, e.water + y, e.z + tz * a + fz * out];
      draw.quad(L.plain, 'black', B(-2.7, 0.65), B(2.7, 0.65), B(-2.7, 2.55), B(2.7, 2.55), [fx, 0, fz], [0, 0, 5.4, 1.9]);
      // two painted arrowheads pointing down the course
      for (const a of [-2.15, 0.25]) {
        for (const [y0, y1] of [[0.82, 1.6], [2.38, 1.6]] as const) draw.quad(L.plain, 'shipYellow', B(a, y0, 0.03), B(a + 0.7, y0, 0.03), B(a + 1.05, y1, 0.03), B(a + 1.75, y1, 0.03), [fx, 0, fz], [0, 0, 0.7, 0.9]);
      }
      draw.box(L.plain, 'steel', e.x + fx * 0.04, e.water + 2.62, e.z + fz * 0.04, 0.16, 0.14, 5.5, e.yaw);
      if (k % 2) continue;
      // a post at the joint with its small lamp, a tyre fender hung on it at the waterline and a bollard on the quay above
      const j = B(3, 0, 0.12);
      draw.cyl(L.plain, 'steel', j[0], e.water - 0.6, j[2], 0.15, 0.15, 3.65, 6, 'none');
      leanAt(glow(PAL.amber, 2.6, j[0], j[2]), j[0], e.water + 3.15, j[2], 0.24, 0.22, 0.24, e.yaw);
      const hub = new THREE.Matrix4().compose(new THREE.Vector3(j[0] + fx * 0.1, e.water + 0.7, j[2] + fz * 0.1), new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(fx, 0, fz)), new THREE.Vector3(1, 1, 1));
      draw.at(L.plain, 'black', j[0], j[2]).cyl(hub, 0.62, 0.55, 0.26, draw.lite ? 6 : 8, 'top');
      if (!draw.lite) draw.at(L.plain, 'steel', j[0], j[2]).cyl(hub, 0.2, 0.18, 0.3, 6, 'top');
      draw.cyl(L.plain, 'yellow', e.x + tx * 3 - fx * 0.55, e.water + 2.6, e.z + tz * 3 - fz * 0.55, 0.24, 0.32, 0.62, 6, 'top');
    }
  }
  const lipStrip = ctx.fx.pulseStrip(PAL.pink, KOW_RATES.gantryChaseHz, 3.4);
  spanBeam(ctx, 3689, { height: 17, strip: lipStrip, line: PAL.amber });
  spanBeam(ctx, 3640, { height: 16, strip: lipStrip, line: PAL.cyan });
  // quay lamps between the stacks, low along the harbour walls
  for (let s = 3282; s < 3560; s += 31) {
    for (const side of [-1, 1] as const) {
      if (!dressable(ctx, s, side, true)) continue;
      const e = edgeAt(spline, s, side, -0.5, ep());
      if (e.wall === 'soft') continue;
      lampMast(glow, draw, e.x, e.water + 6.6, e.z, 0.9, -side * Math.cos(e.yaw), side * Math.sin(e.yaw), PAL.sodium, 0.5);
    }
  }
};
