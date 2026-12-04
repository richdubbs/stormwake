/** Azure Sea-Arches: the rock set. Arches, stacks, needles, the spillway shelf and cliff falls placed against the real terrain. */
import { SOLARIS_STRUCTURES } from '../../layouts/solaris';
import { buildArch, buildStack, buildTube, scatterBoulders, type ArchSpec } from './seaArchesRock';
import { headingDir, inKeepout, isFreeWater, TAU, clampN, lerp, type SeaState, type Sec } from './seaArchesCommon';
import { groundRange } from './seaArchesState';
import { FALL_GAP, buildFall } from './seaArchesWater';

/** What the other passes (flora, shore, light shafts) need to know about the rock. */
type StackStyle = 'tower' | 'spire' | 'mesa' | 'fin' | 'bell';

export interface RockSet {
  lighthouse: { x: number; y: number; z: number } | null;
  /** Arch openings (centre of the opening, direction through it, clear width and height) for sun shafts. */
  openings: Array<{ id: string; x: number; y: number; z: number; dirX: number; dirZ: number; w: number; h: number }>;
  /** Stack tops (flat-ish crowns) for pines / huts / gulls. */
  crowns: Array<{ x: number; y: number; z: number; r: number }>;
}

interface ArchPlan {
  id: string;
  cx: number; cz: number; dirX: number; dirZ: number;
  span: number; pierW: number; pierD: number; crownT: number; crownD: number;
  crownY: number; spring: number; seed: number; skew?: number; shiftL?: number; shiftR?: number;
  notch?: number; strataAmp?: number; strataH?: number; exp?: number; secExp?: number; rough?: number;
  shoulders?: boolean;
}

/** Places an arch's legs on the real terrain footprint (leg bottoms follow the lowest ground under each pier). */
function placeArch(st: SeaState, p: ArchPlan, rng: () => number, set: RockSet): ArchSpec {
  const ctx = st.ctx;
  const ex = -p.dirZ; const ez = p.dirX;
  const Ac = p.span / 2 + p.pierW / 2;
  const XL = Ac + (p.shiftL ?? 0); const XR = Ac + (p.shiftR ?? 0);
  const gl = groundRange(ctx, p.cx - ex * XL, p.cz - ez * XL, ex, ez, p.dirX, p.dirZ, p.pierW / 2, p.pierD / 2);
  const gr = groundRange(ctx, p.cx + ex * XR, p.cz + ez * XR, ex, ez, p.dirX, p.dirZ, p.pierW / 2, p.pierD / 2);
  const spec: ArchSpec = {
    cx: p.cx, cz: p.cz, dirX: p.dirX, dirZ: p.dirZ, span: p.span, pierW: p.pierW, pierD: p.pierD, crownT: p.crownT, crownD: p.crownD,
    soffitY: p.crownY - p.crownT, springY: p.spring, baseL: gl.min - 4, baseR: gr.min - 4, shiftL: p.shiftL, shiftR: p.shiftR,
    skew: p.skew, seed: p.seed, notch: p.notch, strataAmp: p.strataAmp, strataH: p.strataH, exp: p.exp, secExp: p.secExp, rough: p.rough,
  };
  buildArch(st, spec, rng);
  if (p.shoulders !== false) {
    // massive shoulders under each pier: the arch grows out of a rock mass, not out of the sea
    const ground = [gl, gr];
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      const X = side * (side < 0 ? XL : XR);
      const x = p.cx + ex * X; const z = p.cz + ez * X;
      const g = ground[k]!;
      const yBase = g.min - 4;
      const yTop = Math.max(g.max + 3, p.spring - 6);
      buildStack(st, {
        x, z, yBase, yTop, r: p.pierW * 0.66, rTop: p.pierW * 0.56, ratio: (p.pierD / p.pierW) * 0.85, yaw: -Math.atan2(ez, ex),
        seed: p.seed + k * 3.3, notch: yBase < 0 ? 4.5 : 0, bulge: 0.04, flare: 0.12, coarse: true,
      }, rng);
    }
  }
  set.openings.push({
    id: p.id, x: p.cx, y: (p.crownY - p.crownT + p.spring) * 0.5, z: p.cz, dirX: p.dirX, dirZ: p.dirZ, w: p.span,
    h: p.crownY - p.crownT - p.spring + 20,
  });
  return spec;
}

/**
 * Slides an arch along the main line (within +-max m of `sPref`) to the place where both pier masses stay clear of the Grotto
 * corridor; when none does, the position with the most clearance (preferring the layout position).
 */
export function archSite(st: SeaState, sPref: number, span: number, pierW: number, pierD: number, max: number): number {
  const need = 25 + 0.62 * Math.max(pierW, pierD);
  let best = sPref;
  let bestScore = -Infinity;
  for (let ds = 0; ds <= max; ds += 5) {
    for (const sgn of ds === 0 ? [1] : [-1, 1]) {
      const s = sPref + sgn * ds;
      const f = st.ctx.frame(0, s, 0);
      const X = span / 2 + pierW / 2;
      let d = Infinity;
      for (const side of [-1, 1]) d = Math.min(d, st.cave.distance(f.cx + f.rx * side * X, f.cz + f.rz * side * X));
      if (d >= need) return s;
      const score = Math.min(d, need) - ds * 0.05;
      if (score > bestScore) { bestScore = score; best = s; }
    }
  }
  return best;
}

export function buildArches(st: SeaState, rng: () => number, set: RockSet): void {
  const ctx = st.ctx;
  const S = (id: string) => SOLARIS_STRUCTURES.find((s) => s.id === id)!;

  // Arch A (main s 1560): the double arch. Main 124 m span over the channel + a smaller second span on the right stack.
  {
    const a = S('seaArchA');
    const f = ctx.frame(0, archSite(st, 1560, a.span, 30, 42, 40), 0);
    const th = Math.hypot(f.tx, f.tz) || 1;
    const dx = f.tx / th; const dz = f.tz / th;
    placeArch(st, {
      id: 'archA', cx: f.cx, cz: f.cz, dirX: dx, dirZ: dz, span: a.span, pierW: 30, pierD: 42, crownT: 22, crownD: 32,
      crownY: a.height + 6, spring: 34, seed: 3.1, skew: 6,
    }, rng, set);
    const ex = -dz; const ez = dx;
    const X2 = a.span / 2 + 30 + 14;
    placeArch(st, {
      id: 'archA2', cx: f.cx + ex * X2, cz: f.cz + ez * X2, dirX: dx, dirZ: dz, span: 38, pierW: 22, pierD: 34, crownT: 14, crownD: 24,
      crownY: 58, spring: 14, seed: 8.7, skew: -2, shoulders: false,
    }, rng, set);
  }

  // Arch B (main s 2110): the sun-aligned natural bridge (its opening points at the sun: god-rays pour through it).
  {
    const b = S('seaArchB');
    const f = ctx.frame(0, archSite(st, 2110, b.span, 28, 36, 100), 0);
    const th = Math.hypot(f.tx, f.tz) || 1;
    placeArch(st, {
      id: 'archB', cx: f.cx, cz: f.cz, dirX: f.tx / th, dirZ: f.tz / th, span: b.span, pierW: 28, pierD: 36, crownT: 20, crownD: 28,
      crownY: b.height + 8, spring: 30, seed: 5.4, skew: -8,
    }, rng, set);
  }

  // Giant Natural Arch on the island: its piers stand on the plateau, the crown rises well above it.
  {
    const g = S('giantArch');
    const d = headingDir(g.headingDeg);
    const ex = -d.z; const ez = d.x;
    const Ac = g.span / 2 + 14;
    const gl = groundRange(ctx, g.x - ex * Ac, g.z - ez * Ac, ex, ez, d.x, d.z, 14, g.depth / 2);
    const gr = groundRange(ctx, g.x + ex * Ac, g.z + ez * Ac, ex, ez, d.x, d.z, 14, g.depth / 2);
    // the generic island plateau is 55-90 m: the crown has to stand well above it to read as a colossal arch
    const crown = Math.max(g.height, Math.max(gl.max, gr.max) + 64);
    // nudged 8 m west / 12 m north of the layout centre so the east pier stays clear of the Grotto's second skylight shaft
    placeArch(st, {
      id: 'giantArch', cx: g.x - 8, cz: g.z - 12, dirX: d.x, dirZ: d.z, span: g.span, pierW: 34, pierD: g.depth, crownT: 24, crownD: 34,
      crownY: crown, spring: crown - 24 - g.span * 0.66, seed: 1.7, skew: 4,
    }, rng, set);
  }
}

// ───────────────────────────── cliff falls ─────────────────────────────

interface CoastFall {
  id: string; s: number; width: number; steps: number; bow: number; rainbow: number; seed: number;
}

export function buildCoastFalls(st: SeaState, rng: () => number): void {
  const ctx = st.ctx;
  const list: CoastFall[] = [
    { id: 'north', s: 1334, width: 12, steps: 1, bow: 3, rainbow: 15, seed: 11.3 },
    { id: 'archPier', s: 1500, width: 20, steps: 2, bow: 4, rainbow: 19, seed: 23.9 },
    { id: 'bulge', s: 1708, width: 25, steps: 3, bow: 5, rainbow: 25, seed: 37.1 },
    { id: 'giantFall', s: 1838, width: 9, steps: 1, bow: 5, rainbow: 0, seed: 41.7 },
    { id: 'south', s: 2046, width: 14, steps: 2, bow: 3, rainbow: 0, seed: 53.3 },
  ];
  for (const c of list) {
    for (const ds of [0, 26, -26, 52, -52]) {
      const f = ctx.frame(0, c.s + ds, 0);
      const nx = f.rx; const nz = f.rz; // toward the lane (left coast: the island is on the left)
      const bx = f.cx - nx * (f.halfWidth + 6); const bz = f.cz - nz * (f.halfWidth + 6);
      // water toe of the cliff: walk lane-ward from well inside the island until the ground drops below the sea
      let toe = Number.NaN;
      for (let d = -66; d <= 40; d += 1) {
        const g = ctx.ground.heightAt(bx + nx * d, bz + nz * d);
        if (g < 0.4 && ctx.ground.heightAt(bx + nx * (d - 3), bz + nz * (d - 3)) >= 4) { toe = d; break; }
      }
      if (Number.isNaN(toe)) continue;
      let x0 = bx + nx * (toe - 1.2);
      let z0 = bz + nz * (toe - 1.2);
      // where the cliff starts right at the channel edge, sink the foot into the rock so the plunge point stays out of the lane
      for (let k = 0; k < 8 && st.lane.clearance(x0 + nx * FALL_GAP, z0 + nz * FALL_GAP) < 0.4; k++) { x0 -= nx; z0 -= nz; }
      if (st.lane.clearance(x0 + nx * FALL_GAP, z0 + nz * FALL_GAP) < 0.2 || inKeepout(st, x0, z0, c.width * 0.5 + 8)) continue;
      // lip: the clifftop level behind the toe
      let maxG = 0;
      let lid = 12;
      for (let d = 6; d <= 60; d += 2) maxG = Math.max(maxG, ctx.ground.heightAt(x0 - nx * d, z0 - nz * d));
      const lip = clampN(maxG - 1.5, 0, 92);
      for (let d = 6; d <= 60; d += 2) if (ctx.ground.heightAt(x0 - nx * d, z0 - nz * d) >= lip - 1) { lid = d + 4; break; }
      if (lip < 28) continue;
      buildFall(st, {
        id: c.id, x: x0, z: z0, dx: nx, dz: nz, width: c.width, height: lip, steps: c.steps, bow: c.bow, lid, seed: c.seed,
        rainbow: c.rainbow,
      }, rng);
      break;
    }
  }
}

// ───────────────────────────── spillway shelf (arch C) ─────────────────────────────

/**
 * The "sea-arch fall" at main s 1905 (dynamic/curtains hangs a 20 m x 18 m curtain at u 26 from a rock lip 18 m up): a
 * cantilevered stone shelf grows out of a tall right-hand stack and ends right behind the curtain, a tall fall pours
 * from the stack onto it. Boats drive under the shelf (underside ~18 m) and through the curtain, as laid out.
 */
export function buildSpillwayShelf(st: SeaState, rng: () => number, set: RockSet): void {
  const ctx = st.ctx;
  const sS = 1919;
  const fr = ctx.frame(0, sS, 0);
  const th = Math.hypot(fr.tx, fr.tz) || 1;
  const ax = fr.tx / th; const az = fr.tz / th;
  const ex = fr.rx; const ez = fr.rz;
  const hw = fr.halfWidth;
  const uStack = hw + 30;
  const sx = fr.cx + ex * uStack; const sz = fr.cz + ez * uStack;
  const stackR = 21;
  buildStack(st, {
    x: sx, z: sz, yBase: -34, yTop: 70, r: stackR, rTop: 14.5, ratio: 1.15, yaw: -Math.atan2(ez, ex), seed: 6.2, bulge: 0.08, dome: 6,
  }, rng);
  set.crowns.push({ x: sx, y: 72, z: sz, r: 11 });
  // the shelf: tube along e from inside the stack to the curtain lip
  const secs: Sec[] = [];
  const nS = Math.max(8, Math.round(14 * ctx.q.detail));
  const u0 = uStack - 4; const u1 = 10; // from inside the stack to just left of the curtain (curtain spans u 16..36)
  for (let i = 0; i <= nS; i++) {
    const t = i / nS;
    const u = lerp(u0, u1, t);
    const rn = lerp(6.4, 2.5, Math.pow(t, 0.8));
    const yc = 18.7 + rn; // underside stays flat at ~18.7 m (the curtain's lip hangs at 18.3), the top slopes down toward the lip
    secs.push({
      cx: fr.cx + ex * u, cy: yc, cz: fr.cz + ez * u, nx: 0, ny: 1, nz: 0, ax, ay: 0, az, rn, ra: lerp(13.5, 11.5, t),
    });
  }
  for (let k = 1; k <= 3; k++) {
    const a = (k / 3) * Math.PI * 0.5;
    const last = secs[nS]!;
    secs.push({ ...last, cx: last.cx - ex * 3.5 * Math.sin(a), rn: Math.max(0.05, last.rn * Math.cos(a)), ra: Math.max(0.05, last.ra * Math.cos(a)) });
  }
  const b = st.rock(sx, sz);
  buildTube(st, b, secs, { cols: Math.max(8, Math.round(16 * ctx.q.detail)), exp: 3.0, seed: 9.9, strataAmp: 1.5, strataH: 5.5, rough: 1.6, rng, spotRate: 0.5 });
  // the tall fall on the stack's approach-side face
  const nxw = -ax; const nzw = -az;
  const x0 = sx + nxw * (stackR * 0.92); const z0 = sz + nzw * (stackR * 0.92);
  buildFall(st, {
    id: 'spillway', x: x0, z: z0, dx: nxw, dz: nzw, width: 11, height: 64, steps: 2, bow: 4, lid: stackR * 0.8, side: 5, seed: 61.7, rainbow: 16,
  }, rng);
}

// ───────────────────────────── stacks, needles, keyhole, lighthouse ─────────────────────────────

export function buildStackField(st: SeaState, rng: () => number, set: RockSet): void {
  const ctx = st.ctx;
  for (const o of set.openings) st.occupied.push({ x: o.x, z: o.z, r: o.w * 0.7 });
  for (const c of set.crowns) st.occupied.push({ x: c.x, z: c.z, r: c.r * 2 });
  const free = (x: number, z: number, r: number): boolean => isFreeWater(st, x, z, r);
  const stackAt = (s: number, u: number, r: number, h: number, seed: number, style: StackStyle): { x: number; z: number } | null => {
    const f = ctx.frame(0, s, u);
    const rr = style === 'spire' ? r * 0.72 : style === 'fin' ? r * 1.15 : r;
    const hh = style === 'spire' ? h * 1.18 : style === 'mesa' ? h * 0.8 : h;
    if (!free(f.x, f.z, rr)) return null;
    buildStack(st, {
      x: f.x, z: f.z, yBase: -34, yTop: hh, r: rr, ratio: style === 'fin' ? undefined : 0.75 + rng() * 0.5, yaw: rng() * TAU, style,
      leanX: (rng() - 0.5) * hh * (style === 'spire' ? 0.3 : 0.16), leanZ: (rng() - 0.5) * hh * (style === 'spire' ? 0.24 : 0.1), seed,
      // every other kind of stack is weathered crag (gullied, scrubbed ledges) so the field is not one striped rock
      bend: 0.45 + rng() * 0.8, notch: 1.9, crag: style === 'spire' || style === 'mesa' || style === 'fin',
    }, rng);
    set.crowns.push({ x: f.x, y: hh + 2, z: f.z, r: style === 'spire' ? 2 : rr * (style === 'mesa' ? 0.8 : 0.55) });
    return { x: f.x, z: f.z };
  };
  const needles = (cx: number, cz: number, n: number, rad: number, hMin: number, hMax: number, seedBase: number): void => {
    for (let k = 0; k < n; k++) {
      const a = rng() * TAU;
      // they crowd the parent's flanks, so the cluster reads as one broken, many-pinnacled mass
      const d = rad * (0.5 + rng() * 0.55);
      const x = cx + Math.cos(a) * d; const z = cz + Math.sin(a) * d;
      const r = 3.6 + rng() * 4.2;
      // pinnacles may lean into their parent (not through free(), which keeps masses apart), never toward the channel
      if (st.lane.clearance(x, z) < 14 + r || inKeepout(st, x, z, r) || ctx.ground.heightAt(x, z) > -18) continue;
      const h = lerp(hMin, hMax, rng());
      buildStack(st, {
        x, z, yBase: -34, yTop: h * 1.15, r: r * 0.9, ratio: 0.8 + rng() * 0.4, yaw: rng() * TAU, leanX: (rng() - 0.5) * 14, leanZ: (rng() - 0.5) * 14,
        seed: seedBase + k * 1.7, style: 'spire', coarse: true, crag: k % 2 === 0,
      }, rng);
    }
  };

  // lighthouse: on the rocky islet that ends the right-hand headland at the lagoon entrance (a plinth levels its crown)
  {
    const lf = ctx.frame(0, 1456, 105);
    const top = highestGround(st, lf.x, lf.z, 52, 4);
    if (top && top.h > 12 && st.lane.clearance(top.x, top.z) > 20) {
      buildStack(st, {
        x: top.x, z: top.z, yBase: top.h - 16, yTop: top.h + 1.4, r: 10.5, rTop: 9.2, ratio: 1.0, yaw: 0.5, seed: 14.4, bulge: 0.02, dome: 0.8,
        coarse: true, strataAmp: 1.1,
      }, rng);
      set.lighthouse = { x: top.x, y: top.h + 1.9, z: top.z };
      set.crowns.push({ x: top.x + 14, y: top.h - 1, z: top.z - 6, r: 4 });
    }
  }

  // keyhole stack (small natural window) on the outer side of the S-bulge
  for (const [s, u] of [[1780, 118], [1760, 130], [1800, 124]] as const) {
    const f = ctx.frame(0, s, u);
    if (!free(f.x, f.z, 24)) continue;
    st.occupied.push({ x: f.x, z: f.z, r: 26 });
    // the window's axis points at the racing line, so the keyhole reads from the drift
    placeArch(st, {
      id: 'keyhole', cx: f.x, cz: f.z, dirX: -f.rx, dirZ: -f.rz, span: 13, pierW: 17, pierD: 26, crownT: 15, crownD: 20, crownY: 44, spring: 14,
      seed: 17.2, secExp: 3.2, notch: 3, strataAmp: 2.2, strataH: 5.2, rough: 1.8, shoulders: false,
    }, rng, set);
    set.crowns.push({ x: f.x, y: 44, z: f.z, r: 8 });
    needles(f.x, f.z, 2, 34, 18, 34, 71);
    break;
  }

  // sea-stack clusters along the open side of the lagoon
  const clusters: Array<[number, number, number, number, StackStyle]> = [
    [1478, 150, 21, 66, 'tower'], [1612, 168, 17, 52, 'spire'], [1690, 112, 15, 44, 'mesa'], [1858, 100, 18, 58, 'tower'],
    [1996, 118, 14, 40, 'spire'], [1650, 215, 24, 72, 'mesa'], [1766, 196, 13, 38, 'fin'], [2074, 104, 16, 46, 'tower'],
    [1540, 205, 12, 34, 'bell'],
  ];
  clusters.forEach(([s, u, r, h, style], i) => {
    const p = stackAt(s, u, r, h, 20 + i * 3.7, style);
    if (p) needles(p.x, p.z, 2 + (i % 2), r * 1.15, h * 0.3, h * 0.78, 90 + i * 5);
  });
}

/** Highest terrain point within `radius` of (x, z): where a plinth-and-tower can stand on an existing islet. */
export function highestGround(st: SeaState, x: number, z: number, radius: number, step: number): { x: number; z: number; h: number } | null {
  let best: { x: number; z: number; h: number } | null = null;
  for (let dx = -radius; dx <= radius; dx += step) {
    for (let dz = -radius; dz <= radius; dz += step) {
      if (dx * dx + dz * dz > radius * radius) continue;
      const h = st.ctx.ground.heightAt(x + dx, z + dz);
      if (h > -900 && (!best || h > best.h)) best = { x: x + dx, z: z + dz, h };
    }
  }
  return best;
}

export function buildSeaRock(st: SeaState): RockSet {
  const ctx = st.ctx;
  const rng = ctx.rng('seaArches:rock');
  const set: RockSet = { lighthouse: null, openings: [], crowns: [] };
  buildArches(st, rng, set);
  buildSpillwayShelf(st, rng, set);
  buildCoastFalls(st, rng);
  buildStackField(st, rng, set);
  // boulders fallen at every pier and stack foot
  const rb = ctx.rng('seaArches:boulders');
  scatterBoulders(st, st.spots.feet, Math.round(28 * ctx.q.density), 1.4, 4.0, rb, 500);
  return set;
}
