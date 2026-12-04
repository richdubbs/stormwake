/**
 * SHEET-PILE REVETMENT along the foot of the canyon walls (gorge, and the outflow rapids through outflowRapids.ts):
 * corrugated interlocking steel sheets standing out of the water, a concrete capping beam with hazard-painted bays and
 * low amber marker lamps. It is the route edge: it follows |u| = half width exactly where the channel ends, so the next
 * few hundred metres of both banks read at a glance, also across the shallow bays where the terrain wall stands far back.
 *
 * Footprint: the terrain face stands AT the channel edge, so the revetment is a facing on it: nothing reaches more than
 * REVETMENT_PROUD inside |u| = half width, which is where the wall already is for a hull.
 */
import type { MaterialKind } from '../../../core/contracts';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, TrackFrame } from '../kit/types';
import type { Canyon } from './gorgeCommon';

/** Most the revetment (cap, lamps and paint included) reaches past |u| = half width into the channel, m. */
export const REVETMENT_PROUD = 0.2;
/** How far the back of the capping beam stands outside |u| = half width, m. */
export const REVETMENT_BACK = 0.95;

export interface RevetmentSink {
  surface(kind: MaterialKind, x: number, z: number): GeoBuilder;
  emissive(color: string, intensity: number, x: number, z: number): GeoBuilder;
}

export interface RevetmentOptions {
  s0: number;
  s1: number;
  sink: RevetmentSink;
  /** Emissive of the marker lamps (an existing bucket of the calling module: no new draw). */
  lamp: readonly [string, number];
  /** Extra exclusion (alt-lane mouths, set pieces standing in the wall line). */
  skip?: (s: number, side: -1 | 1) => boolean;
  /** Set the whole facing this far back into the wall (m), where less reach into the channel is allowed. */
  shift?: number;
  /** Stand the quay this much higher (m): where the water runs in standing waves. */
  lift?: number;
}

export interface RevetmentStats {
  panels: number;
  lamps: number;
  /** Largest reach (m) of the sheet piles inside |u| = half width. */
  proud: number;
  /** [x, y, z, s, side] of every sheet-pile vertex pair (tests: clearance from the lanes). */
  samples: number[];
}

const TOP = 2.15;
const CAP_H = 0.46;
const FOOT = -1.4;
const CAP_FRONT = -0.2;
const CAP_BACK = REVETMENT_BACK;
const PILE_FRONT = -0.19;
const PILE_BACK = -0.015;

interface Station { s: number; x: number; z: number; rx: number; rz: number; y: number; hw: number; ok: boolean; bay: boolean }

export function buildRevetment(ctx: BuildContext, canyon: Canyon, side: -1 | 1, opt: RevetmentOptions, stats: RevetmentStats): void {
  const coarse = ctx.q.density < 0.75;
  const sparse = ctx.q.density < 0.4;
  const k = sparse ? 2.2 : coarse ? 1.45 : 1;
  // one corrugation: front flange, web back, rear flange, web out
  const steps = [1.95 * k, 0.6 * k, 1.95 * k, 0.6 * k];
  const offs = [PILE_FRONT, PILE_FRONT, PILE_BACK, PILE_BACK];
  const rnd = ctx.rng(`gorge:piles:${side}:${Math.round(opt.s0)}`);
  const quayTop = TOP + (opt.lift ?? 0);
  const f = {} as TrackFrame;
  const e = {} as TrackFrame;
  let probedAt = -1e9;
  let standing = false;
  let bay = false;
  const station = (s: number): Station => {
    ctx.frame(0, s, 0, 0, f);
    const hw = f.halfWidth;
    ctx.frame(0, s, side * hw, 0, e);
    // the terrain probe is a bisection: the wall is sampled every few metres, the sheets follow the spline exactly
    if (Math.abs(s - probedAt) >= 3) {
      probedAt = s;
      const u = canyon.wallU(s, side, e.y + 0.5);
      // terrain standing inside the channel (nozzle patch, silo foot): no revetment there
      standing = u < hw - 0.5;
      const hi = canyon.wallU(s, side, e.y + quayTop);
      bay = Number.isNaN(hi) || hi > hw + 1.4;
    }
    const ok = !standing && !(opt.skip?.(s, side) ?? false);
    return { s, x: f.cx, z: f.cz, rx: f.rx, rz: f.rz, y: e.y, hw, ok, bay };
  };
  const shift = opt.shift ?? 0;
  const at = (st: Station, off: number, h: number, out: Float32Array, i: number): void => {
    const u = side * (st.hw + off + shift);
    out[i] = st.x + st.rx * u;
    out[i + 1] = st.y + h;
    out[i + 2] = st.z + st.rz * u;
  };
  const quad = (g: GeoBuilder, a: Station, oa0: number, ha0: number, oa1: number, ha1: number, b: Station, ob0: number, hb0: number, ob1: number, hb1: number, flip: boolean): void => {
    const p = new Float32Array(12);
    at(a, oa0, ha0, p, 0); at(b, ob0, hb0, p, 3); at(a, oa1, ha1, p, 6); at(b, ob1, hb1, p, 9);
    g.grid(2, 2, p, { flip });
  };
  // front faces look into the channel: grid fronts face (column x row), which is the right of travel (see GeoBuilder.grid)
  const face = side > 0;

  let s = opt.s0;
  let phase = 0;
  let prev = station(s);
  let sectionEnd = s;
  let kind: MaterialKind = 'rustSteel';
  let top = quayTop;
  let capPrev = prev;
  let capCount = 0;
  let lampAt = opt.s0 + 9 + (side > 0 ? 13 : 0);
  let hazardAt = opt.s0 + 4;
  while (s < opt.s1 - 0.05) {
    const ds = Math.min(steps[phase]!, opt.s1 - s);
    s += ds;
    const cur = station(s);
    if (s > sectionEnd) {
      sectionEnd = s + 22 + rnd() * 16;
      kind = rnd() < 0.7 ? 'rustSteel' : 'paintedSteel';
      top = quayTop - rnd() * 0.12;
    }
    // the lowest preset drops the corrugation: one flat sheet under each stretch of the capping beam (built with it below)
    if (!sparse && prev.ok && cur.ok) {
      const o0 = offs[phase]!;
      const o1 = offs[(phase + 1) % 4]!;
      // the recessed webs are the darker coated steel, so the corrugation reads from a long way off
      quad(opt.sink.surface(phase === 2 ? 'paintedSteel' : kind, cur.x, cur.z), prev, o0, FOOT, o0, top, cur, o1, FOOT, o1, top, face);
      stats.panels++;
      stats.proud = Math.max(stats.proud, -o0 - shift, -o1 - shift);
      if (stats.samples.length < 6000 && phase === 0) stats.samples.push(cur.x + cur.rx * side * (cur.hw + o1 + shift), cur.y, cur.z + cur.rz * side * (cur.hw + o1 + shift), cur.s, side);
    }
    phase = (phase + 1) % 4;
    capCount++;
    // the capping beam is straight between joints: short enough everywhere that its chord stays on the channel edge
    if (capCount >= (sparse ? 2 : 4) || s >= opt.s1 - 0.05 || !cur.ok) {
      if (capPrev.ok && cur.ok) {
        const conc = opt.sink.surface('concrete', cur.x, cur.z);
        const y0 = quayTop - 0.08;
        const y1 = y0 + CAP_H;
        if (sparse) {
          const sheet = opt.sink.surface((stats.panels & 1) === 0 ? 'rustSteel' : 'paintedSteel', cur.x, cur.z);
          quad(sheet, capPrev, PILE_FRONT, FOOT, PILE_FRONT, y0, cur, PILE_FRONT, FOOT, PILE_FRONT, y0, face);
          stats.panels++;
          stats.proud = Math.max(stats.proud, -PILE_FRONT - shift);
        }
        // the nosing, hazard-painted every few bays (the paint IS the face there: nothing stands in front of it)
        const painted = cur.s >= hazardAt;
        if (painted) hazardAt = cur.s + 19;
        const nose = painted ? opt.sink.surface('hazard', cur.x, cur.z) : conc;
        quad(nose, capPrev, CAP_FRONT, y0, CAP_FRONT, y1, cur, CAP_FRONT, y0, CAP_FRONT, y1, face);
        quad(conc, capPrev, CAP_FRONT, y1, CAP_BACK, y1, cur, CAP_FRONT, y1, CAP_BACK, y1, face); // walkway top
        // across a bay the back of the quay shows: give it a face and a deeper footing
        if (cur.bay || capPrev.bay) quad(conc, capPrev, CAP_BACK, y1, CAP_BACK, FOOT, cur, CAP_BACK, y1, CAP_BACK, FOOT, face);
        if (cur.s >= lampAt) {
          lampAt = cur.s + (sparse ? 80 : coarse ? 48 : 33);
          const u = side * (cur.hw + 0.12 + shift);
          const yaw = Math.atan2(cur.rx, cur.rz) + Math.PI / 2;
          const x = cur.x + cur.rx * u;
          const z = cur.z + cur.rz * u;
          opt.sink.emissive(opt.lamp[0], opt.lamp[1], x, z).boxAt(x, cur.y + y1 + 0.14, z, 0.26, 0.28, 0.4, yaw);
          stats.lamps++;
        }
      }
      capPrev = cur;
      capCount = 0;
    }
    prev = cur;
  }
}

export const newRevetmentStats = (): RevetmentStats => ({ panels: 0, lamps: 0, proud: 0, samples: [] });
