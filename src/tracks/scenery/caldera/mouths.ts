/**
 * CALDERA ABYSS, THE DOORWAY MOUTHS (the secret routes' windows in the main's wall): the terrain style cuts the generic wall face of the
 * main over `calderaSecretMouths()` (a little over 60 m of the main's wall, on the side of each level route); this module is the rock
 * that stands in its place: a basalt face with an arched opening where the route's DoorwayDef lets the human's boat through, a thick
 * ring of jointed stones and stepped piers round the opening, buttresses of unlike depth and height over the face, and caged lamps
 * (the main's edge colour of that side) hanging from the ring.
 *
 * The Toppled Rig's doorway is shut until the rig collapses (the physics window opens with the catastrophe): behind the steel frame of
 * the mine's old loading portal lies a rockfall that is drawn until the impact, so a window in the rock is only ever there when the boat
 * can fly through it.
 *
 * The face is the style's wall, not a copy of it: its cross-section is `calderaTerrainStyle.wall` run through the terrain's own profile
 * (the same functions the terrain asks), so at both ends of the cut it meets the cliff ledge for ledge and a retune of the wall moves
 * the face with it. The face looks into the channel (tests/caldera-scenery measures its normals).
 */
import * as THREE from 'three/webgpu';
import type { TrackLayout } from '../../../core/types';
import type { BuildContext, SceneryModule } from '../kit/types';
import { compress, crestNode, fillProfile, nodeCount } from '../terrain/profile';
import type { WallBlend, WallQuery } from '../terrain/styleTypes';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { boulder, columnBetween, pipe, spike } from './art/geo';
import { cagedLantern } from './art/lamp';
import { rock, rockMaterial } from './art/materials';
import { blocksRoute } from './clear';
import { PAL, clamp, site } from './common';
import { calderaFx, ownedPart } from './fxKit';
import { calderaSecretMouths } from './secrets/omit';
import { calderaTerrainStyle } from './terrainStyle';
import { CALDERA_ROUTE_DEFS } from '../../layouts/caldera/routes';

export interface MouthPlan {
  key: string;
  branch: number;
  side: -1 | 1;
  /** The stretch of the main's wall the face stands for (the terrain's cut). */
  s0: number;
  s1: number;
  /** The stretch the opening itself stands in. */
  core: { s0: number; s1: number };
  /** The doorway's window along the main (the DoorwayDef), or null when the route has none. */
  door: { s0: number; s1: number } | null;
  /** Height of the opening over the water (m). */
  openH: number;
  /** Closed (plugged) until the catastrophe has hit. */
  event: boolean;
}

export interface MouthInfo extends MouthPlan { pieces: number; crest: number; studs: number; columns: number; plug: boolean }

let lastInfo: MouthInfo[] = [];
/** What the last build made (tests). */
export const mouthsInfo = (): readonly MouthInfo[] => lastInfo;

/** Lean of the generic basalt face (tan), as terrainStyle's basalt() sets it. */
const LEAN = 0.035;

/** The mouths of the layout's level routes: pure (the layout and the omit hook). */
export function mouthPlans(ctx: { layout: TrackLayout }): MouthPlan[] {
  const out: MouthPlan[] = [];
  for (const m of calderaSecretMouths()) {
    const def = CALDERA_ROUTE_DEFS.find((d) => d.key === m.key);
    if (!def) continue;
    const branch = ctx.layout.branches.findIndex((b) => b.secret?.id === def.secretId);
    if (branch < 1) continue;
    const door = ctx.layout.branches[branch]!.doorway;
    const tunnel = ctx.layout.tunnels.find((t) => t.branch === branch);
    out.push({
      key: m.key, branch, side: m.side, s0: m.s0, s1: m.s1, core: { s0: m.core0, s1: m.core1 },
      door: door ? { s0: door.s0, s1: door.s1 } : null,
      openH: clamp(tunnel ? tunnel.height * 0.7 : 16, 10, 22),
      event: def.key === 'rig',
    });
  }
  return out;
}

const blend = {} as WallBlend;
const query: WallQuery = {
  branch: 0, s: 0, mainS: 0, side: -1, hw: 30, cy: 0, yEdge: 0, depth: 30, wall: 'hard', slope: 0, seaLevel: calderaTerrainStyle.seaLevel, soft: 0, open: 0,
};

/** Crest of the main's wall over the centre-line water at s on `side` (what the terrain style asks for). */
export function wallCrest(ctx: Parameters<typeof site>[0], s: number, side: -1 | 1): number {
  const f = site(ctx, s, 0, 0);
  query.s = s; query.mainS = s; query.side = side; query.hw = f.halfWidth; query.cy = f.cy;
  query.yEdge = site(ctx, s, side * f.halfWidth, 0).y;
  calderaTerrainStyle.wall(query, blend);
  return (blend.mix < 0.5 ? blend.a : blend.b).H;
}

/** Rock roughness of the face, away from the channel only (m): nothing of it ever stands inside the water. */
const jag = (s: number, t: number): number => Math.abs(Math.sin(s * 0.53 + t * 11.7) * 0.55 + Math.sin(s * 1.31 - t * 5.2) * 0.35) + 0.25 * Math.max(0, Math.sin(s * 0.21 + t * 7.3)) * 4 * t;

/** The main wall's own cross-section at one distance: `d` out from the channel edge and `h` over its water, up to the crest `top`. */
interface WallProfile { s: number; d: Float32Array; h: Float32Array; top: number }

const profiles = new WeakMap<object, Map<string, WallProfile>>();

function wallProfile(ctx: BuildContext, side: -1 | 1, s: number): WallProfile {
  let memo = profiles.get(ctx);
  if (!memo) profiles.set(ctx, (memo = new Map()));
  const key = `${side}:${s.toFixed(2)}`;
  let out = memo.get(key);
  if (out) return out;
  const f = site(ctx, s, 0, 0);
  const e = site(ctx, s, side * f.halfWidth, 0);
  query.s = s; query.mainS = s; query.side = side; query.hw = f.halfWidth; query.cy = f.cy; query.yEdge = e.y;
  calderaTerrainStyle.wall(query, blend);
  // the terrain's own tessellation of the strata on this preset (../terrain/index.ts)
  const Ns = ctx.quality === 'ultra' ? 9 : ctx.quality === 'high' ? 8 : 4;
  const d = new Float32Array(nodeCount(Ns));
  const h = new Float32Array(nodeCount(Ns));
  fillProfile(blend.mix < 0.5 ? blend.a : blend.b, {
    Ns, fe: 10, ex: e.x, ez: e.z, ox: f.rx * side, oz: f.rz * side, yEdge: e.y, cy: f.cy, s, sea: calderaTerrainStyle.seaLevel,
    land: () => 0, fill: false,
  }, d, h);
  // the inside of a bend squeezes the wall's far nodes, as the terrain does (../terrain/stations.ts)
  const a = site(ctx, s - 14, 0, 0);
  const b = site(ctx, s + 14, 0, 0);
  const la = Math.hypot(a.tx, a.tz) || 1;
  const lb = Math.hypot(b.tx, b.tz) || 1;
  const turn = Math.atan2((a.tx / la) * (b.tz / lb) - (a.tz / la) * (b.tx / lb), (a.tx / la) * (b.tx / lb) + (a.tz / la) * (b.tz / lb));
  const kt = side * (turn / Math.max(4, Math.hypot(b.cx - a.cx, b.cz - a.cz)));
  const room = kt > 1e-4 ? Math.max(12, 0.8 * (1 / kt - f.halfWidth)) : Infinity;
  for (let k = 1; k < d.length; k++) d[k] = compress(d[k]!, room);
  memo.set(key, (out = { s, d, h, top: crestNode(Ns) }));
  return out;
}

/** How far out the terrain's wall stands at height `y` over the edge water. */
function wallOut(p: WallProfile, y: number): number {
  if (y <= 0) return 0;
  for (let j = 3; j <= p.top; j++) {
    if (p.h[j]! < y) continue;
    const span = p.h[j]! - p.h[j - 1]!;
    return p.d[j - 1]! + (p.d[j]! - p.d[j - 1]!) * (span > 1e-4 ? (y - p.h[j - 1]!) / span : 1);
  }
  return p.d[p.top]!;
}

/**
 * How far beyond the channel edge the face stands at (s, y). At both ends of the cut it is exactly the terrain's wall, ledges and all,
 * so no seam shows; toward the opening it stands steeper, with a rough of its own.
 */
function faceOut(ctx: BuildContext, side: -1 | 1, s: number, y: number, ends: Ends): number {
  const wall = wallOut(wallProfile(ctx, side, s), y);
  const k = smooth(Math.min(s - ends[0], ends[1] - s) / 11);
  const own = LEAN * Math.max(0, y) + jag(s, Math.max(0, y) / 50) * (y <= 0 ? 0.35 : 1);
  return wall + (own + (wall - own) * 0.45 - wall) * k;
}

type Ends = readonly [number, number];
const smooth = (t: number): number => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };

/**
 * The face grid over main distance [a, b] on `side`; `bottom(s)` is the arch height (0 = to the water) and the top the wall's crest.
 * The front of the face looks INTO the channel (the grid's front is colDir x rowDir = up x tangent = the left of travel, so the left
 * wall flips it). `ends` is the whole cut the face belongs to.
 */
export function faceGrid(
  ctx: BuildContext, g: GeoBuilder, side: -1 | 1, a: number, b: number, bottom: (s: number) => number, depth: number, ends: Ends = [a, b],
): number {
  const rows = Math.max(2, Math.ceil((b - a) / (ctx.quality === 'low' ? 4.6 : 2.5)) + 1);
  const top = wallProfile(ctx, side, a).top;
  const cols = top + 2;
  const pts = new Float32Array(rows * cols * 3);
  const wys = new Float32Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    const s = a + ((b - a) * i) / (rows - 1);
    const f = site(ctx, s, 0, 0);
    const hw = f.halfWidth;
    const edge = site(ctx, s, side * hw, 0).y;
    const prof = wallProfile(ctx, side, s);
    const arch = bottom(s);
    const crest = prof.h[top]!;
    for (let j = 0; j < cols; j++) {
      // column 0 is the foot, then the terrain's own face nodes, then two for the lid back to the land the terrain keeps
      let y = j === 0 ? -5 : prof.h[Math.min(top, j + 1)]!;
      if (arch > 0) y = Math.max(arch, y);
      let u = faceOut(ctx, side, s, Math.min(y, crest), ends);
      if (j >= top) {
        const back = prof.d[top]! + 1.6;
        u = j === top ? (u + back) / 2 : Math.max(back, u + 0.5);
        y = crest + (j === top ? 0.15 : -0.1);
      }
      const p = site(ctx, s, side * (hw + u + depth), 0);
      const o = (i * cols + j) * 3;
      pts[o] = p.x; pts[o + 1] = edge + y; pts[o + 2] = p.z;
      wys[i * cols + j] = edge;
    }
  }
  g.grid(rows, cols, pts, { flip: side < 0, waterYs: wys });
  return rows;
}

/** The underside of the arch, running back from the face into the rock: the opening has depth. */
function reveal(ctx: BuildContext, g: GeoBuilder, side: -1 | 1, a: number, b: number, arch: (s: number) => number, back: number, ends: Ends): void {
  const rows = Math.max(2, Math.ceil((b - a) / 2.5) + 1);
  const pts = new Float32Array(rows * 3 * 3);
  const wys = new Float32Array(rows * 3);
  for (let i = 0; i < rows; i++) {
    const s = a + ((b - a) * i) / (rows - 1);
    const f = site(ctx, s, 0, 0);
    const edge = site(ctx, s, side * f.halfWidth, 0).y;
    const out = faceOut(ctx, side, s, arch(s), ends) + 0.2;
    const u = f.halfWidth + out;
    // low at the feet of the arch it stays in the doorway's own strip: the hidden route's water lies right behind
    const lowest = Math.min(arch(s - 3.5), arch(s + 3.5));
    const deep = Math.min(back, Math.max(0.4, 4.4 - out) + (back - 0.4) * smooth((lowest - 4.8) / 2.5));
    for (let j = 0; j < 3; j++) {
      const k = j / 2;
      const p = site(ctx, s, side * (u + deep * k), 0);
      const o = (i * 3 + j) * 3;
      pts[o] = p.x; pts[o + 1] = edge + arch(s) + jag(s, k) * 0.7 * k; pts[o + 2] = p.z;
      wys[i * 3 + j] = edge;
    }
  }
  g.grid(rows, 3, pts, { flip: side > 0, waterYs: wys });
}

/**
 * The opening reaches as far each way as the hidden route's water cuts into the face: from `from` (the arch's own end) toward `to`
 * (the end of the cut), the last distance at which a face standing to the water would stand in that route.
 */
function archEnd(ctx: BuildContext, side: -1 | 1, from: number, to: number, ends: Ends): number {
  const dir = Math.sign(to - from);
  let end = from;
  for (let s = from; (to - s) * dir > 1; s += dir * 0.5) {
    const f = site(ctx, s, 0, 0);
    const p = site(ctx, s, side * (f.halfWidth + faceOut(ctx, side, s, 2, ends)), 2);
    // (and a little beyond: the face over the arch's foot is still low enough there to be in a boat's way)
    if (blocksRoute(ctx, p.x, p.y, p.z, -1.8)) end = s + dir * 4;
  }
  return end;
}

/** The opening: a half ellipse over main distance [a, b], `openH` high, in the face of the cut `ends`. */
interface Door { side: -1 | 1; a: number; b: number; sc: number; half: number; openH: number; ends: Ends }

const archY = (d: Door, s: number): number => {
  const x = clamp((s - d.sc) / d.half, -1, 1);
  return d.openH * Math.sqrt(Math.max(0, 1 - x * x));
};

interface ArchPoint { x: number; y: number; z: number; edge: number }

/**
 * A point round the opening: `th` 0..PI along the half ellipse, `out` metres along its outward normal (into the rock above and beside),
 * `back` metres behind the face (`rim`: behind the face at the opening's own edge, so a ring stands proud of the receding cliff above).
 * A piece of radius `r` near the water is held outside the channel.
 */
function archPoint(ctx: BuildContext, d: Door, th: number, out: number, back: number, r = 0, rim = false): ArchPoint {
  const nx = Math.cos(th) / d.half;
  const ny = Math.sin(th) / d.openH;
  const l = Math.hypot(nx, ny) || 1;
  const s = d.sc + d.half * Math.cos(th) + (nx / l) * out;
  const y = d.openH * Math.sin(th) + (ny / l) * out;
  const f = site(ctx, s, 0, 0);
  const edge = site(ctx, s, d.side * f.halfWidth, 0).y;
  let u = faceOut(ctx, d.side, s, Math.max(0, rim ? d.openH * Math.sin(th) : y), d.ends) + back;
  if (y < 6) u = Math.max(u, r - 0.15);
  const p = site(ctx, s, d.side * (f.halfWidth + u), 0);
  return { x: p.x, y: edge + y, z: p.z, edge };
}

/** Length of the half ellipse (m). */
const archLength = (d: Door): number => (Math.PI * (3 * (d.half + d.openH) - Math.sqrt((3 * d.half + d.openH) * (d.half + 3 * d.openH)))) / 2;

/** Nothing of the door frame stands where a boat in the hidden route could meet it. */
const inRoute = (ctx: BuildContext, p: ArchPoint, r: number): boolean => p.y - p.edge < 6.5 && blocksRoute(ctx, p.x, p.y, p.z, r * 0.5);

/** A pier or buttress of stacked drums, each a little off the one below, so the joints read; returns the drums standing. */
function jointed(ctx: BuildContext, points: ReadonlyArray<ArchPoint>, r: number, rnd: () => number): number {
  let n = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const p = points[i]!;
    const q = points[i + 1]!;
    if (q.y - p.y < 0.8 || inRoute(ctx, p, r) || (p.y < p.edge && blocksRoute(ctx, p.x, p.edge + 1, p.z, r * 0.5))) continue;
    const rr = r * (0.84 + rnd() * 0.3);
    columnBetween(rock(ctx, 'basalt', p.x, p.z, p.edge), p.x + (rnd() - 0.5) * 0.4, p.y, p.z + (rnd() - 0.5) * 0.4, q.x, q.y - 0.12, q.z, rr, Math.floor(rnd() * 4), rnd() * 3);
    n++;
  }
  return n;
}

/**
 * The door frame: a thick ring of jointed basalt stones round the opening with a keystone at its crown, a rougher fan of columns
 * standing out of the rock behind the ring, and three stepped piers of drums at each foot. A `shattered` frame (the rig route,
 * which the collapse tore open) is made of pairs of thinner stones set unevenly, so no face of it is broad from either side.
 */
function archStones(ctx: BuildContext, d: Door, rnd: () => number, shattered = false): number {
  let n = 0;
  const low = ctx.quality === 'low';
  const count = Math.round(clamp(archLength(d) / (low ? 4.8 : 3.5), 12, 30));
  for (let k = 0; k < count; k++) {
    const key = Math.abs(k - (count - 1) / 2) < 0.6;
    const r = (key ? 2.1 : 1.5) * (0.86 + rnd() * 0.28);
    const out = r * 0.9 + (rnd() - 0.5) * 0.5;
    const back = (k % 2) * 0.55 - 0.45 - (key ? 0.35 : 0);
    const from = archPoint(ctx, d, (Math.PI * (k + 0.07)) / count, out, back, r, true);
    const to = archPoint(ctx, d, (Math.PI * (k + 0.93)) / count, out + (rnd() - 0.5) * 0.4, back + (rnd() - 0.5) * 0.3, r, true);
    if (inRoute(ctx, from, r) || inRoute(ctx, to, r)) continue;
    if (shattered) {
      // two thinner stones where one stood, one riding out of line with the other
      for (const [dOut, dBack, size] of [[-0.42, -0.1, 0.66], [0.6, 0.45, 0.56]] as const) {
        const jog = (rnd() - 0.5) * 0.5;
        const a = archPoint(ctx, d, (Math.PI * (k + 0.07 + jog)) / count, out + dOut * r, back + dBack + (rnd() - 0.5) * 0.5, r * size, true);
        const b = archPoint(ctx, d, (Math.PI * (k + 0.8 + jog + rnd() * 0.3)) / count, out + dOut * r + (rnd() - 0.5) * 0.7, back + dBack + (rnd() - 0.5) * 0.6, r * size, true);
        if (inRoute(ctx, a, r * size) || inRoute(ctx, b, r * size)) continue;
        columnBetween(rock(ctx, dOut < 0 && k % 3 !== 1 ? 'ash' : 'basalt', a.x, a.z, a.edge), a.x, a.y, a.z, b.x, b.y, b.z, r * size, Math.floor(rnd() * 4), rnd() * 2);
        n++;
      }
    } else {
      // the ring is of the paler tuff, so the doorway's outline stands out of the dark face
      columnBetween(rock(ctx, key || k % 4 !== 1 ? 'ash' : 'basalt', from.x, from.z, from.edge), from.x, from.y, from.z, to.x, to.y, to.z, r, Math.floor(rnd() * 4), rnd() * 2);
      n++;
    }
  }
  // a second, black ring set back inside the opening, and teeth under the crown: the mouth has a throat
  const inner = ctx.quality === 'low' ? 0 : Math.max(8, Math.round(count * 0.75));
  for (let k = 0; k < inner; k++) {
    const r = (0.75 + rnd() * 0.45) * (shattered ? 0.68 : 1);
    const from = archPoint(ctx, d, (Math.PI * (k + 0.05)) / inner, 0.15, 3.6 + rnd() * 0.8, r);
    const to = archPoint(ctx, d, (Math.PI * (k + 0.95)) / inner, 0.15 + (rnd() - 0.5) * 0.6, 3.6 + rnd() * 0.8, r);
    if (inRoute(ctx, from, r) || inRoute(ctx, to, r)) continue;
    const g = rock(ctx, 'obsidian', from.x, from.z, from.edge);
    columnBetween(g, from.x, from.y, from.z, to.x, to.y, to.z, r, Math.floor(rnd() * 4), rnd() * 2);
    n++;
    const th = (Math.PI * (k + 0.5)) / inner;
    if (th > 0.7 && th < Math.PI - 0.7) {
      const hang = archPoint(ctx, d, th, -0.2, 1.4 + rnd() * 2.4);
      if (hang.y - hang.edge > 9) spike(rock(ctx, 'basalt', hang.x, hang.z, hang.edge), hang.x, hang.y + 0.4, hang.z, 0.45 + rnd() * 0.35, 1.2 + rnd() * 2.2, Math.floor(rnd() * 3), rnd() * 6, (rnd() - 0.5) * 0.2);
    }
  }
  if (shattered) {
    // each foot of the torn arch stands on a short colonnade bedded under the face, so the rock overhead is visibly carried and
    // neither foot is a thin flat blade seen from the water behind
    for (const [end, inward] of [[d.a, 1], [d.b, -1]] as const) {
      for (let k = 0; k < (low ? 3 : 5); k++) {
        const s = end + inward * (k * 1.25 - 1.1 + rnd() * 0.5);
        const r = 0.82 - k * 0.07 + rnd() * 0.16;
        const h = Math.max(1.6, archY(d, s + inward * 1.2)) + 1.1 + rnd() * 1.3;
        const f = site(ctx, s, 0, 0);
        const edge = site(ctx, s, d.side * f.halfWidth, 0).y;
        const p = site(ctx, s, d.side * (f.halfWidth + Math.max(r - 0.1, faceOut(ctx, d.side, s, h * 0.6, d.ends) + 0.15 + (k % 2) * 0.75)), 0);
        const mid = edge + h * (0.4 + rnd() * 0.22);
        const g = rock(ctx, 'basalt', p.x, p.z, edge);
        columnBetween(g, p.x, edge - 5, p.z, p.x + (rnd() - 0.5) * 0.3, mid, p.z + (rnd() - 0.5) * 0.3, r, Math.floor(rnd() * 4), rnd() * 3);
        columnBetween(g, p.x + (rnd() - 0.5) * 0.3, mid - 0.15, p.z + (rnd() - 0.5) * 0.3, p.x + (rnd() - 0.5) * 0.5, edge + h, p.z + (rnd() - 0.5) * 0.5, r * 0.86, Math.floor(rnd() * 4), rnd() * 3);
        n += 2;
      }
    }
  }
  const fan = Math.round(count * (low ? 0.4 : 0.8));
  for (let k = 0; k < fan; k++) {
    const th = (Math.PI * (k + 0.5)) / fan;
    const r = 0.75 + rnd() * 0.45;
    const from = archPoint(ctx, d, th, 2.3 + rnd() * 0.5, 0.7 + rnd() * 0.5, r);
    const to = archPoint(ctx, d, th + (rnd() - 0.5) * 0.08, 4.4 + rnd() * 3.8, 0.9 + rnd() * 0.9, r);
    if (from.y - from.edge < 2.4 || inRoute(ctx, from, r)) continue;
    columnBetween(rock(ctx, 'basalt', from.x, from.z, from.edge), from.x, from.y, from.z, to.x, to.y, to.z, r, Math.floor(rnd() * 4), rnd() * 2);
    n++;
  }
  for (const [end, dir] of [[d.a, -1], [d.b, 1]] as const) {
    for (let k = 0; k < 3; k++) {
      const s = end + dir * (0.7 + k * 2.15);
      const r = 1.55 - k * 0.22;
      const h = d.openH * (0.66 - k * 0.18) * (0.88 + rnd() * 0.26);
      const f = site(ctx, s, 0, 0);
      const edge = site(ctx, s, d.side * f.halfWidth, 0).y;
      const stack: ArchPoint[] = [];
      for (let y = -5; ; y += 3.1 + rnd() * 1.3) {
        const at = Math.min(y, h);
        const u = Math.max(faceOut(ctx, d.side, s, Math.max(0, at), d.ends) + r * 0.35 + k * 0.2, r - 0.15);
        const p = site(ctx, s, d.side * (f.halfWidth + u), 0);
        stack.push({ x: p.x, y: edge + at, z: p.z, edge });
        if (y >= h) break;
      }
      if (shattered) {
        // the pier is split: two thinner shafts, the one behind broken off lower
        n += jointed(ctx, stack, r * 0.68, rnd);
        const behind = stack.slice(0, Math.max(2, Math.ceil(stack.length * (0.5 + rnd() * 0.3)))).map((p) => ({ ...p, x: p.x + f.tx * dir * r * 0.95 + f.rx * d.side * r * 0.45, z: p.z + f.tz * dir * r * 0.95 + f.rz * d.side * r * 0.45 }));
        n += jointed(ctx, behind, r * 0.52, rnd);
      } else {
        n += jointed(ctx, stack, r, rnd);
      }
    }
  }
  return n;
}

/**
 * Buttresses over the whole face: columns of unlike thickness standing proud of it by unlike depths, some broken off low, some
 * rising past the crest, so neither the face nor the skyline is one flat sheet. Above the opening they stand on the ring.
 */
function buttresses(ctx: BuildContext, side: -1 | 1, ends: Ends, door: Door | null, rnd: () => number): number {
  let n = 0;
  const lean = ctx.quality === 'medium' || ctx.quality === 'low';
  for (let s = ends[0] + 1.2; s < ends[1] - 0.8; s += (2.5 + rnd() * 2.2) * (ctx.quality === 'low' ? 2.4 : lean ? 1.7 : 1)) {
    const prof = wallProfile(ctx, side, s);
    const crest = prof.h[prof.top]!;
    const over = door !== null && s > door.a - 5 && s < door.b + 5;
    if (over && ctx.quality === 'low') continue;
    const y0 = over ? archY(door, s) + 4.6 + rnd() * 2 : -5;
    const y1 = over ? y0 + Math.max(0, crest - y0) * (0.3 + rnd() * 0.85) : crest * (0.24 + rnd() * 0.9);
    if (y1 - Math.max(0, y0) < 3.5) continue;
    const r = (0.7 + rnd() * 0.95) * (lean ? 1.25 : 1);
    const proud = r * (0.05 + rnd() * 0.6);
    const f = site(ctx, s, 0, 0);
    const edge = site(ctx, s, side * f.halfWidth, 0).y;
    const stack: ArchPoint[] = [];
    for (let y = y0; ; y += (4.5 + rnd() * 3.5) * (lean ? 1.8 : 1)) {
      const at = Math.min(y, y1);
      let u = faceOut(ctx, side, s, clamp(at, 0, crest), ends) + proud;
      if (at < 6) u = Math.max(u, r - 0.15);
      const p = site(ctx, s, side * (f.halfWidth + u), 0);
      stack.push({ x: p.x, y: edge + at, z: p.z, edge });
      if (y >= y1) break;
    }
    n += jointed(ctx, stack, r, rnd);
    // fallen blocks along the foot
    if (!over && rnd() < 0.45 && ctx.quality !== 'low') {
      const p = site(ctx, s, side * (f.halfWidth + 1.1 + rnd() * 0.8), 0);
      if (!blocksRoute(ctx, p.x, edge + 1, p.z, 1)) boulder(rock(ctx, 'basalt', p.x, p.z, edge), p.x, edge - 0.1, p.z, 0.9 + rnd() * 0.4, 0.7 + rnd() * 0.9, 1 + rnd() * 0.6, Math.floor(rnd() * 4), rnd() * 6);
    }
  }
  return n;
}

/** A caged lamp hung from the stone at `p` on a stout iron stem, its middle at height `y`. */
function lantern(ctx: BuildContext, p: ArchPoint, y: number, color: string): void {
  const iron = ctx.kit.surface('rustSteel', p.x, p.z, false);
  const plain = ctx.quality === 'medium' || ctx.quality === 'low';
  // the anchor plate in the rock, the stem and its collar, then a hooded lantern head (art/lamp.ts): a lamp, never a lit block
  iron.boxAt(p.x, p.y - 0.06, p.z, 0.62, 0.2, 0.62);
  pipe(iron, p.x, p.y, p.z, p.x, y + 0.36, p.z, 0.11, plain ? 3 : 5);
  if (!plain) iron.cylAt(p.x, (p.y + y) / 2 + 0.2, p.z, 0.2, 0.2, 0.14, 6);
  cagedLantern(iron, ctx.kit.emissive(color, 3.2, p.x, p.z), p.x, y - 0.44, p.z, 0.92, Math.atan2(p.x, p.z), !plain);
}

/** Lamps along the opening, hung from the ring (the main's edge colour of that side, bright enough to find the door in the haze). */
function hangLamps(ctx: BuildContext, d: Door, color: string, out: number, back: number): number {
  let n = 0;
  for (let s = d.a + 3.4; s < d.b - 2.8; s += ctx.quality === 'low' ? 7.2 : 5.4) {
    const th = Math.acos(clamp((s - d.sc) / d.half, -1, 1));
    const p = archPoint(ctx, d, th, out, back, 0, true);
    const y = p.y - 1.15;
    if (y - p.edge < 3.2) continue;
    lantern(ctx, p, y, color);
    n++;
  }
  return n;
}

/** The mine's old loading portal: a riveted truss bent round the opening, its legs in the water. */
function steelPortal(ctx: BuildContext, d: Door): void {
  const plain = ctx.quality === 'medium' || ctx.quality === 'low';
  const N = ctx.quality === 'low' ? 9 : plain ? 11 : 16;
  let prev: [ArchPoint, ArchPoint] | null = null;
  for (let k = 0; k <= N; k++) {
    const th = (Math.PI * k) / N;
    const inner = archPoint(ctx, d, th, -1.15, -0.5, 0.3, true);
    const outer = archPoint(ctx, d, th, 0.15, -0.5, 0.3, true);
    if (k === 0 || k === N) { inner.y = inner.edge - 3; outer.y = outer.edge - 3; }
    const iron = ctx.kit.surface('rustSteel', inner.x, inner.z, false);
    pipe(iron, inner.x, inner.y, inner.z, outer.x, outer.y, outer.z, 0.13, plain ? 3 : 5);
    if (!plain) iron.sphereAt(outer.x, outer.y, outer.z, 0.34, 0.34, 0.34, 6, 4);
    if (prev) {
      const [pi, po] = prev;
      pipe(iron, pi.x, pi.y, pi.z, inner.x, inner.y, inner.z, 0.24, plain ? 4 : 6);
      pipe(iron, po.x, po.y, po.z, outer.x, outer.y, outer.z, 0.24, plain ? 4 : 6);
      pipe(iron, pi.x, pi.y, pi.z, outer.x, outer.y, outer.z, 0.1, plain ? 3 : 4);
    }
    prev = [inner, outer];
  }
}

/** A broken bed of the fallen face: an irregular slab `len` along local x, `thick` high and `deep` through, no two faces square. */
function brokenSlab(g: GeoBuilder, x: number, y: number, z: number, len: number, thick: number, deep: number, yaw: number, pitch: number, roll: number, rnd: () => number): void {
  const a = (): number => 0.72 + rnd() * 0.56;
  const h = len / 2;
  g.prism(xf(x, y, z, 1, 1, 1, yaw, pitch, roll), [
    -h, -thick * 0.42 * a(), -len * 0.08, -thick * 0.55 * a(), h * 0.95 * a(), -thick * 0.3, h * 0.82, thick * 0.34 * a(),
    len * (0.02 + rnd() * 0.2), thick * 0.55 * a(), -h * 0.86 * a(), thick * 0.34,
  ], deep);
}

/**
 * The rockfall that shuts the rig route: a dark back wall set into the opening and, heaped against it, the broken beds of the
 * face that came down (slabs of unlike size lying roughly as they fell, a few stood on edge), snapped basalt columns lying
 * across them and small stuff in the joints.
 */
function rockfall(ctx: BuildContext, d: Door, g: GeoBuilder, rnd: () => number): void {
  const rows = Math.max(2, Math.ceil((d.b - d.a) / 2.5) + 1);
  const cols = 7;
  const pts = new Float32Array(rows * cols * 3);
  const wys = new Float32Array(rows * cols);
  const lean = ctx.quality === 'medium' || ctx.quality === 'low';
  for (let i = 0; i < rows; i++) {
    const s = d.a + ((d.b - d.a) * i) / (rows - 1);
    const f = site(ctx, s, 0, 0);
    const edge = site(ctx, s, d.side * f.halfWidth, 0).y;
    for (let j = 0; j < cols; j++) {
      const t = j / (cols - 1);
      const y = -5 + (archY(d, s) + 5.4) * t;
      const u = faceOut(ctx, d.side, s, Math.max(0, y), d.ends) + 3.2 + jag(s * 1.7, t) * 1.3;
      const q = site(ctx, s, d.side * (f.halfWidth + u), 0);
      const o = (i * cols + j) * 3;
      pts[o] = q.x; pts[o + 1] = edge + y; pts[o + 2] = q.z;
      wys[i * cols + j] = edge;
    }
  }
  g.grid(rows, cols, pts, { flip: d.side < 0, waterYs: wys });
  const grow = ctx.quality === 'low' ? 1.65 : lean ? 1.3 : 1;
  const place = (s: number, y: number, back: number, r: number): ArchPoint => {
    const f = site(ctx, s, 0, 0);
    const edge = site(ctx, s, d.side * f.halfWidth, 0).y;
    const u = Math.max(faceOut(ctx, d.side, s, Math.max(0, y), d.ends) + back, r - 0.2);
    const p = site(ctx, s, d.side * (f.halfWidth + u), 0);
    return { x: p.x, y: edge + y, z: p.z, edge };
  };
  const wallYaw = (s: number): number => { const f = site(ctx, s, 0, 0); return Math.atan2(-f.tz, f.tx); };
  for (let s = d.a + 1; s < d.b - 0.6; s += 2.3 * grow) {
    const a = archY(d, s);
    // heaped highest here and there, with dark gaps left under the crown
    const heap = a * clamp(0.6 + 0.3 * Math.sin(s * 0.29 + 1.3) + (rnd() - 0.5) * 0.24, 0.3, 0.95);
    for (let y = -0.5; y < heap; ) {
      const high = clamp(y / Math.max(1, heap), 0, 1);
      // a few great blocks, most of middling size, smaller toward the top of the heap
      const great = rnd() < 0.14;
      const len = (great ? 4 + rnd() * 1.8 : 1.4 + rnd() * rnd() * 3) * grow * (1 - high * 0.36);
      const thick = (great ? 1.5 + rnd() * 0.9 : 0.55 + rnd() * 0.75) * grow * (1 - high * 0.2);
      const deep = (great ? 2.4 : 1.2) + rnd() * 1.4;
      const p = place(s + (rnd() - 0.5) * 1.8, y + thick * 0.4, 0.5 + high * 1.6 + rnd() * 0.9, deep * 0.62);
      const onEdge = rnd() < 0.13;
      const yaw = wallYaw(s) + (rnd() - 0.5) * 0.9;
      const roll = onEdge ? (rnd() < 0.5 ? -1 : 1) * (0.8 + rnd() * 0.6) : (rnd() - 0.5) * 0.5;
      g.waterY = p.edge;
      brokenSlab(g, p.x, p.y, p.z, len, thick, deep, yaw, (rnd() - 0.5) * 0.55, roll, rnd);
      // small stuff caught in the joint above it
      if (ctx.quality !== 'low' && rnd() < 0.5) {
        const r = 0.28 + rnd() * 0.42;
        const q = place(s + (rnd() - 0.5) * 2.4, y + thick * 0.95, 0.35 + high * 1.5 + rnd() * 0.5, r);
        boulder(g, q.x, q.y, q.z, r, r * 0.7, r * (0.8 + rnd() * 0.5), Math.floor(rnd() * 4), rnd() * 6, (rnd() - 0.5) * 1.2);
      }
      y += thick * (0.74 + rnd() * 0.2);
    }
  }
  // snapped columns of the face lying every way across the heap (each built from its middle out, so both ends show a break)
  const logs = ctx.quality === 'low' ? 7 : 18;
  for (let k = 0; k < logs; k++) {
    const s = d.a + 4 + ((d.b - d.a - 8) * (k + rnd() * 0.8)) / logs;
    const y = rnd() * rnd() * archY(d, s) * 0.62;
    const len = 2 + rnd() * rnd() * 5.5;
    const lean = rnd() * 1.15;
    const s2 = clamp(s + (rnd() < 0.5 ? -1 : 1) * Math.cos(lean) * len, d.a + 1.2, d.b - 1.2);
    const y2 = clamp(y + Math.sin(lean) * len, 0, archY(d, s2) - 0.8);
    const r = 0.42 + rnd() * 0.38;
    const p = place(s, y - 0.2, 0.2 + rnd() * 0.6, r);
    const q = place(s2, y2, 0.7 + rnd() * 0.9, r);
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, mz = (p.z + q.z) / 2;
    g.waterY = p.edge;
    columnBetween(g, mx, my, mz, p.x, p.y, p.z, r, Math.floor(rnd() * 4), rnd() * 3);
    columnBetween(g, mx, my, mz, q.x, q.y, q.z, r * 0.97, Math.floor(rnd() * 4), rnd() * 3);
  }
  // a skirt of broken pieces awash along the foot
  for (let s = d.a + 2; s < d.b - 1.5; s += (ctx.quality === 'low' ? 5.5 : 2.7) + rnd() * 1.6) {
    const r = 0.45 + rnd() * rnd() * 1.1;
    const p = place(s, -0.25, 0.1 + rnd() * 0.5, r);
    g.waterY = p.edge;
    boulder(g, p.x, p.y, p.z, r, r * 0.55, r * (0.7 + rnd() * 0.6), Math.floor(rnd() * 4), rnd() * 6, (rnd() - 0.5) * 0.8);
  }
}

export const mouthsModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const plans = mouthPlans(ctx);
  const info: MouthInfo[] = [];
  const owned: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const plugs: Array<{ mesh: THREE.Mesh }> = [];
  for (const p of plans) {
    const mid = (p.s0 + p.s1) / 2;
    const f0 = site(ctx, mid, 0, 0);
    const face = (): GeoBuilder => rock(ctx, 'basalt', f0.cx, f0.cz, f0.cy, false);
    const rnd = ctx.rng(`mouth:${p.key}`);
    const ends: Ends = [p.s0, p.s1];
    let pieces = 0;
    let studs = 0;
    let columns = 0;
    let a = p.door ? Math.max(p.core.s0 + 4, p.door.s0) : 0;
    let b = p.door ? Math.min(p.core.s1 - 4, p.door.s1) : 0;
    if (p.door) { a = archEnd(ctx, p.side, a, p.s0, ends); b = archEnd(ctx, p.side, b, p.s1, ends); }
    if (p.door && b - a > 6) {
      const d: Door = { side: p.side, a, b, sc: (a + b) / 2, half: (b - a) / 2, openH: p.openH, ends };
      const arch = (s: number): number => archY(d, s);
      faceGrid(ctx, face(), p.side, p.s0, a, () => 0, 0, ends);
      if (p.s1 - b > 0.5) faceGrid(ctx, face(), p.side, b, p.s1, () => 0, 0, ends);
      faceGrid(ctx, face(), p.side, a, b, arch, 0, ends);
      reveal(ctx, face(), p.side, a, b, arch, 6, ends);
      pieces = p.s1 - b > 0.5 ? 3 : 2;
      columns = archStones(ctx, d, rnd, p.event) + buttresses(ctx, p.side, ends, d, rnd);
      const col = p.side < 0 ? PAL.left : PAL.right;
      if (p.event) {
        steelPortal(ctx, d);
        studs = hangLamps(ctx, d, col, -1.15, -0.45);
        // the plug: a rockfall in the opening, drawn until the rig has fallen
        const g = new GeoBuilder();
        rockfall(ctx, d, g, rnd);
        const geo = g.build(true);
        const mesh = new THREE.Mesh(geo, rockMaterial(ctx, 'rubble'));
        mesh.name = 'caldera:mouthPlug';
        mesh.userData.noMerge = true;
        mesh.userData.cullDist = 900;
        mesh.frustumCulled = true;
        ctx.root.add(mesh);
        owned.push(mesh);
        geos.push(geo);
        plugs.push({ mesh });
      } else {
        studs = hangLamps(ctx, d, col, 0.1, -1.2);
      }
    } else {
      faceGrid(ctx, face(), p.side, p.s0, p.s1, () => 0, 0);
      columns = buttresses(ctx, p.side, ends, null, rnd);
      pieces = 1;
    }
    info.push({ ...p, pieces, crest: wallCrest(ctx, mid, p.side), studs, columns, plug: p.event && p.door !== null });
  }
  if (owned.length > 0 || plans.length > 0) {
    ownedPart(ctx, owned, geos, () => {
      // the event route is shut (the rockfall) until the catastrophe has hit
      const open = fx.cat.phase === 2;
      for (const pl of plugs) pl.mesh.visible = !open;
    });
  }
  lastInfo = info;
};
