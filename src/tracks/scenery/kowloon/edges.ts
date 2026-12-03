/**
 * THE VISIBILITY SYSTEM of Kowloon Deluge. Night, a Category-5 typhoon, black-obsidian water: "i cant even see the game at all"
 * is the owner's standing complaint, so the channel says where it is with light of its own, lap-long, never relying on the sky:
 *
 *  - NEON POSTS on both edges of the main channel (left cyan, right hot pink), one every 24 m per side (staggered by 12 m so the
 *    boat always sees one ahead), one every 8 m through every corner, squeeze and drop (from 40 m before it to 10 m after);
 *  - WALL STUDS (waterline lamps) every 6 m and WET NEON on the walls: a wet concrete kerb with a lit nosing, broken streaks of
 *    neon standing on it and a hot line the black water reflects, so the surface and the wall are never a void near the route;
 *  - LIT LANE ARROWS before every corner: three amber chevron boards (one, two, three chevrons) on the outer wall, 80, 55 and
 *    30 m before the corner begins, pulsing at 0.7 Hz;
 *  - RIM and FILL LIGHTS registered with the light pool: a floodlight spot every 64 m (volumetric, so the rain shows its cone),
 *    a coloured point light every 32 m, an amber beacon at every corner.
 *
 * Posts and bands hang on the wall plane as relief (0.3 m proud of the wall: the generic terrain and tunnel shells start exactly at
 * the channel edge), stand on the quay where the wall is soft, and are left out over doorways of hidden routes, omitted terrain
 * rows and wherever another channel is.
 *
 * `planEdges` is the whole layout of it as plain data: the module draws it and tests/kowloon-scenery.test.ts proves it.
 */
import type { TrackLayout } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { aimSpot, type BuildContext, type SceneryModule } from '../kit/types';
import {
  Clear, PAL, clearOf, edgeAt, hash01, inDoorway, mainDoorways, mainFeatures, omitted, panel, post, quad, ribbon, sideColor, type Doorway, type EdgePoint,
  type Feature,
} from './kit';
import { ball, leanAt, L, liteOf, pyramidAt, staticDraw } from './city/draw';
import { barrel, gem } from './city/models';
import { KOW_RATES, KOW_PATTERNS } from './patterns';

/** Posts stand this far inside the water edge on a hard wall (relief on the wall plane), m. */
export const RELIEF_M = 0.3;
/** Posts stand this far outside the water edge on a soft bank, m. */
export const QUAY_OUT_M = 1.3;
/** Lane arrows on a soft bank stand this far outside the water edge, on two legs, m. */
export const ARROW_QUAY_OUT_M = 1.8;

export const EDGE = {
  postSpacing: KOW_PATTERNS.posts.periodM,
  denseSpacing: KOW_PATTERNS.postsDense.periodM,
  studSpacing: KOW_PATTERNS.studs.periodM,
  floodSpacing: 64,
  rimSpacing: 32,
  /** Dense marking starts this far before a corner / squeeze / drop and ends this far after it. */
  denseBefore: 40,
  denseAfter: 10,
  arrowStations: [80, 55, 30] as readonly number[],
  postHeight: 3.6,
  /** Emissive colours x intensities. */
  postIntensity: 3.2,
  lineIntensity: 3.0,
  glowIntensity: 0.9,
  /** The lit nosing of the kerb at the waterline. */
  kerbIntensity: 2.0,
  studIntensity: 3.0,
} as const;

export interface EdgeMarker { s: number; side: -1 | 1; dense: boolean; soft: boolean; x: number; y: number; z: number; yaw: number }
export interface EdgeArrow { s: number; side: -1 | 1; chevrons: number; turn: -1 | 1; feature: number; x: number; y: number; z: number; yaw: number; /** Stands on the quay (a soft bank has no wall to hang on). */ soft: boolean }
export interface EdgeLight { s: number; side: -1 | 1; kind: 'flood' | 'rim' | 'beacon'; x: number; y: number; z: number; tx: number; ty: number; tz: number }
export interface EdgeRun { side: -1 | 1; pts: Array<{ s: number; x: number; y: number; z: number }> }

export interface EdgePlan {
  posts: EdgeMarker[];
  studs: EdgeMarker[];
  arrows: EdgeArrow[];
  lights: EdgeLight[];
  runs: EdgeRun[];
  features: Feature[];
}

export interface PlanInput {
  spline: TrackSpline;
  doorways: readonly Doorway[];
  layout: Pick<TrackLayout, 'tunnels'>;
  clear: Clear | null;
  /** Spacing of the studs (6 m on high; wider on lower presets). */
  studStep?: number;
}

/** True when the main-loop stretch at s has no wall to hang a mark on, or the mark would stand in another channel. */
function skipAt(inp: PlanInput, s: number, side: -1 | 1, e: EdgePoint): boolean {
  if (inDoorway(inp.doorways, side, s) || omitted(s)) return true;
  if (inp.clear && inp.clear.blocked(e.x, e.y + 1, e.z, 0.1, s)) return true;
  return false;
}

const edgeScratch = {} as EdgePoint;

export function planEdges(inp: PlanInput): EdgePlan {
  const { spline } = inp;
  const L = spline.mainLength;
  const features = mainFeatures(spline);
  const plan: EdgePlan = { posts: [], studs: [], arrows: [], lights: [], runs: [], features };
  const dense = (s: number): boolean => features.some((f) => s >= f.s0 - EDGE.denseBefore && s <= f.s1 + EDGE.denseAfter);

  for (const side of [-1, 1] as const) {
    // posts: staggered by half a spacing between the sides
    const make = (s: number, d: boolean): EdgeMarker | null => {
      const e = edgeAt(spline, s, side, 0, edgeScratch);
      const soft = e.wall === 'soft';
      const p = edgeAt(spline, s, side, soft ? QUAY_OUT_M : -RELIEF_M, edgeScratch);
      return skipAt(inp, s, side, p) ? null : { s, side, dense: d, soft, x: p.x, y: p.y, z: p.z, yaw: p.yaw };
    };
    const mine: EdgeMarker[] = [];
    for (let s = side < 0 ? 0 : EDGE.postSpacing / 2; s < L;) {
      const d = dense(s);
      const m = make(s, d);
      if (m) mine.push(m);
      s += d ? EDGE.denseSpacing : EDGE.postSpacing;
    }
    // the seam of the lap: the walk starts at a different offset on each side and ends wherever the spacing leaves it, so the
    // gap across the start line can be up to a spacing and a half; evenly spaced posts across it close the gap
    if (mine.length > 1) {
      const first = mine[0]!; const last = mine[mine.length - 1]!;
      const closing = first.s + L - last.s;
      if (closing > EDGE.postSpacing + 0.01) {
        const n = Math.ceil(closing / EDGE.postSpacing) - 1;
        const tail: EdgeMarker[] = []; const head: EdgeMarker[] = [];
        for (let k = 1; k <= n; k++) {
          const s = last.s + (closing * k) / (n + 1);
          const m = make(s >= L ? s - L : s, dense(s >= L ? s - L : s));
          if (m) (s >= L ? head : tail).push(m);
        }
        mine.push(...tail);
        mine.unshift(...head);
      }
    }
    plan.posts.push(...mine);
    // studs
    const step = inp.studStep ?? EDGE.studSpacing;
    for (let s = step * 0.5 + (side > 0 ? step * 0.5 : 0); s < L; s += step) {
      const p = edgeAt(spline, s, side, -RELIEF_M * 0.8, edgeScratch);
      if (p.wall === 'soft' || skipAt(inp, s, side, p)) continue;
      plan.studs.push({ s, side, dense: false, soft: false, x: p.x, y: p.y + 1.35, z: p.z, yaw: p.yaw });
    }
    // runs of wall bands (every 6 m, broken where there is no wall)
    let run: EdgeRun | null = null;
    for (let s = 0; s <= L; s += 6) {
      const p = edgeAt(spline, s, side, -RELIEF_M, edgeScratch);
      const ok = p.wall !== 'soft' && !skipAt(inp, s, side, p);
      if (!ok) { run = null; continue; }
      if (!run || run.pts.length >= 24) {
        const prev: EdgeRun | null = run;
        run = { side, pts: [] };
        // overlap by one point so consecutive runs leave no gap
        if (prev) run.pts.push(prev.pts[prev.pts.length - 1]!);
        plan.runs.push(run);
      }
      run.pts.push({ s, x: p.x, y: p.y, z: p.z });
    }
    plan.runs = plan.runs.filter((r) => r.pts.length > 1);
  }

  // lane arrows on the outer wall, before every corner
  features.forEach((f, fi) => {
    if (f.kind !== 'corner' || f.turn === 0) return;
    const side: -1 | 1 = f.turn > 0 ? 1 : -1; // a left turn (+1) runs the right wall
    EDGE.arrowStations.forEach((before, i) => {
      const s = f.s0 - before;
      const soft = edgeAt(spline, s, side, 0, edgeScratch).wall === 'soft';
      const p = edgeAt(spline, s, side, soft ? ARROW_QUAY_OUT_M : -RELIEF_M, edgeScratch);
      if (skipAt(inp, s, side, p)) return;
      plan.arrows.push({ s, side, chevrons: i + 1, turn: f.turn as -1 | 1, feature: fi, x: p.x, y: p.y + 1.1, z: p.z, yaw: p.yaw, soft });
    });
    // an amber beacon on the outer wall at the corner's start
    const b = edgeAt(spline, f.s0 + 6, side, -RELIEF_M * 2, edgeScratch);
    if (!skipAt(inp, f.s0 + 6, side, b)) {
      plan.lights.push({ s: f.s0 + 6, side, kind: 'beacon', x: b.x, y: b.y + 5.5, z: b.z, tx: b.x, ty: b.y, tz: b.z });
    }
  });

  // rim lights and floodlights (the pool lights the nearest few; registering them all costs nothing at run time)
  let k = 0;
  for (let s = 8; s < L; s += EDGE.rimSpacing, k++) {
    const side: -1 | 1 = k % 2 === 0 ? -1 : 1;
    const p = edgeAt(spline, s, side, -RELIEF_M * 2, edgeScratch);
    if (skipAt(inp, s, side, p)) continue;
    const soft = p.wall === 'soft';
    // across the channel and a little ahead, on the water
    const ax = edgeAt(spline, s + 14, side === -1 ? 1 : -1, -p.hw * 0.55, {} as EdgePoint);
    plan.lights.push({ s, side, kind: 'rim', x: p.x, y: p.y + (soft ? 4.2 : 3.4), z: p.z, tx: ax.x, ty: ax.water, tz: ax.z });
  }
  k = 0;
  for (let s = 20; s < L; s += EDGE.floodSpacing, k++) {
    const side: -1 | 1 = k % 2 === 0 ? 1 : -1;
    const p = edgeAt(spline, s, side, -RELIEF_M * 2, edgeScratch);
    if (skipAt(inp, s, side, p)) continue;
    const ax = edgeAt(spline, s + 22, side === -1 ? 1 : -1, -p.hw * 0.4, {} as EdgePoint);
    plan.lights.push({ s, side, kind: 'flood', x: p.x, y: p.y + 7.5, z: p.z, tx: ax.x, ty: ax.water, tz: ax.z });
  }
  plan.lights.sort((a, b) => a.s - b.s);
  return plan;
}

/** Light of each kind: [colour left, colour right, candela, distance m, spot half angle or 0, volumetric]. */
const FLOOD = { left: '#8fe8ff', right: '#ff9fd0', cd: 2600, dist: 85, angle: 0.55, vol: 0.7 } as const;
const RIM = { cd: 220, dist: 38 } as const;
const BEACON = { color: PAL.amber, cd: 700, dist: 46, vol: 0.6 } as const;

export const buildKowloonEdges: SceneryModule = (ctx: BuildContext) => {
  const { kit } = ctx;
  const high = ctx.q.quality === 'high' || ctx.q.quality === 'ultra';
  const thin = ctx.q.quality === 'low';
  const plan = planEdges({
    spline: ctx.spline, doorways: mainDoorways(ctx), layout: ctx.layout, clear: clearOf(ctx),
    studStep: high ? 6 : ctx.q.quality === 'medium' ? 9 : 12,
  });

  // posts: a neon bar and a hot cap (hard walls), a lit pole on the quay (soft banks)
  for (const m of plan.posts) {
    const col = sideColor(m.side);
    if (m.soft) {
      const g = ctx.ground.heightAt(m.x, m.z);
      const base = g > -900 && Math.abs(g - m.y) < 6 ? g : m.y;
      kit.emissive(col, EDGE.postIntensity, m.x, m.z).cylAt(m.x, base - 0.2, m.z, 0.16, 0.16, EDGE.postHeight + 0.2, 6, 'none');
      const cap = kit.emissive(PAL.ice, 4.2, m.x, m.z); const top = base + EDGE.postHeight + 0.15;
      if (thin) gem(cap, m.x, top, m.z, 0.34, 0.3);
      else barrel(cap, m.x, top, m.z, 0.34, 0.3, ctx.q.quality === 'medium' ? 4 : 6);
    } else {
      leanAt(kit.emissive(col, EDGE.postIntensity, m.x, m.z), m.x, m.y + 0.6 + EDGE.postHeight / 2, m.z, 0.24, EDGE.postHeight, 0.24, m.yaw);
      // the hot cap is the post's second part, a small pyramid: low draws the bar alone (fewer emissive triangles, fewer emissive chunks)
      if (!thin) pyramidAt(kit.emissive(PAL.ice, 4.2, m.x, m.z), m.x, m.y + 0.6 + EDGE.postHeight + 0.04, m.z, 0.56, 0.44, m.yaw);
    }
  }

  // studs: small lamps set in the wall at the waterline (only the face the channel sees)
  for (const m of plan.studs) {
    const nx = -m.side * Math.cos(m.yaw); const nz = m.side * Math.sin(m.yaw);
    panel(kit.emissive(sideColor(m.side), EDGE.studIntensity, m.x, m.z), m.x + nx * 0.05, m.y - 0.16, m.z + nz * 0.05, -Math.sin(m.yaw), -Math.cos(m.yaw), 0.55, 0.32, nx, nz);
  }

  // the water's edge along the walls: a wet concrete kerb with a lit nosing, broken neon streaks standing on it (the reflection of
  // the street off the wet wall, never a solid band of one colour) and the hot line above
  const draw = staticDraw(ctx);
  for (const run of plan.runs) {
    const col = sideColor(run.side);
    const face = (run.side * -1) as -1 | 1;
    const at = (dy: number): Array<readonly [number, number, number]> => run.pts.map((p) => [p.x, p.y + dy, p.z] as const);
    const mid = run.pts[run.pts.length >> 1]!;
    for (let i = 1; i < run.pts.length; i++) {
      const p = run.pts[i - 1]!; const q = run.pts[i]!;
      const dx = q.x - p.x; const dz = q.z - p.z; const len = Math.hypot(dx, dz) || 1;
      // the inward normal: left of travel on a right-hand wall
      const nx = (run.side * dz) / len; const nz = (-run.side * dx) / len;
      draw.quad(L.plain, 'concrete', [p.x, p.y - 0.5, p.z], [q.x, q.y - 0.5, q.z], [p.x, p.y + 0.52, p.z], [q.x, q.y + 0.52, q.z], [nx, 0, nz], [p.s, 0.4, p.s + len, 1.42]);
      if (thin || (!high && i % 2 === 0)) continue;
      const streaks = high && i % 2 ? 2 : 1;
      for (let k = 0; k < streaks; k++) {
        const h = hash01(p.s * 1.37 + k * 5.11 + run.side * 3.3);
        const t = (k + 0.15 + h * 0.7) / streaks;
        const wd = (0.16 + hash01(h * 91) * 0.34) / len;
        const y = p.y + (q.y - p.y) * t;
        const top = 0.95 + hash01(h * 53) * 1.25;
        const A = (u: number, v: number): [number, number, number] => [p.x + dx * u + nx * 0.03, y + v, p.z + dz * u + nz * 0.03];
        quad(kit.emissive(col, EDGE.glowIntensity, mid.x, mid.z), A(t - wd / 2, 0.68), A(t + wd / 2, 0.68), A(t - wd / 2, top), A(t + wd / 2, top), [nx, 0, nz]);
      }
    }
    ribbon(kit.emissive(col, EDGE.kerbIntensity, mid.x, mid.z), at(0.55), 0.1, face);
    ribbon(kit.emissive(col, EDGE.lineIntensity, mid.x, mid.z), at(2.7), 0.16, face);
  }

  // lane arrows: amber chevrons that pulse (a slow chase, 0.7 Hz) on a dark plate
  const arrowMat = ctx.fx.pulseStrip(PAL.amber, KOW_RATES.chevronChaseHz, 3.2);
  for (const a of plan.arrows) {
    const tx = -Math.sin(a.yaw); const tz = -Math.cos(a.yaw);
    const nx = -a.side * -tz; const nz = -a.side * tx; // toward the channel: -side * right, right = (-tz... see below)
    // right = (cos yaw, -sin yaw) for a yaw about +Y with local -Z forward
    const rx = Math.cos(a.yaw); const rz = -Math.sin(a.yaw);
    void nx; void nz;
    const fx = -a.side * rx; const fz = -a.side * rz;
    const b = ctx.kit.custom(arrowMat, a.x, a.z);
    b.uvScale = 0.02;
    const plate = kit.surface('paintedSteel', a.x, a.z, false);
    const width = 2.7 * a.chevrons + 1.2;
    panel(plate, a.x + fx * 0.04, a.y, a.z + fz * 0.04, tx, tz, width, 3.4, fx, fz);
    if (a.soft) {
      // on the quay the board stands on two legs behind its lower edge
      for (const sg of [-1, 1]) post(plate, a.x + tx * sg * (width / 2 - 0.5) - fx * 0.2, a.y - 1.1, a.z + tz * sg * (width / 2 - 0.5) - fz * 0.2, 0.13, 2.6);
    }
    for (let c = 0; c < a.chevrons; c++) {
      const along = (c - (a.chevrons - 1) / 2) * 2.7;
      for (const arm of [-1, 1] as const) {
        // each arm: from the tail (along - 0.9, mid + arm * 1.2) to the tip (along + 0.9, mid)
        const ax = (u: number, v: number): [number, number, number] => [
          a.x + tx * u + fx * 0.1, a.y + 1.7 + v, a.z + tz * u + fz * 0.1,
        ];
        const t0 = [along - 0.9, arm * 1.25] as const; const t1 = [along + 0.9, 0] as const;
        const dx = t1[0] - t0[0]; const dy = t1[1] - t0[1];
        const l = Math.hypot(dx, dy); const px = (-dy / l) * 0.28; const py = (dx / l) * 0.28;
        quad(b, ax(t0[0] - px, t0[1] - py), ax(t0[0] + px, t0[1] + py), ax(t1[0] - px, t1[1] - py), ax(t1[0] + px, t1[1] + py), [fx, 0, fz]);
      }
    }
  }

  // lights
  for (const l of plan.lights) {
    if (l.kind === 'flood') {
      ctx.lights.add({
        x: l.x, y: l.y, z: l.z, color: l.side < 0 ? FLOOD.left : FLOOD.right, intensity: FLOOD.cd, distance: FLOOD.dist,
        spot: aimSpot(l.x, l.y, l.z, l.tx, l.ty, l.tz, FLOOD.angle, 0.5), volumetric: FLOOD.vol,
      });
      leanAt(kit.emissive(PAL.ice, 4.2, l.x, l.z), l.x, l.y, l.z, 0.55, 0.3, 0.55, Math.atan2(l.tx - l.x, l.tz - l.z) + Math.PI);
    } else if (l.kind === 'rim') {
      ctx.lights.add({ x: l.x, y: l.y, z: l.z, color: sideColor(l.side), intensity: RIM.cd, distance: RIM.dist });
    } else {
      const phase = l.s * 0.13;
      ctx.lights.add({
        x: l.x, y: l.y, z: l.z, color: BEACON.color, intensity: BEACON.cd, distance: BEACON.dist, volumetric: BEACON.vol,
        pulse: (t) => 0.7 + 0.3 * Math.sin(t * Math.PI * 2 * KOW_RATES.neonSwellHz + phase),
      });
      ball(kit.emissive(PAL.amber, 4, l.x, l.z), liteOf(ctx), l.x, l.y, l.z, 0.32, 0.32, 0.32, 6, 4);
    }
  }
};
