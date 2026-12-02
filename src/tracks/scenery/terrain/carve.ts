/**
 * FaceIndex: keeps terrain OUT of other channels and trenches it along other channels' cliff faces.
 *
 * Every channel (all branches, both sides) publishes its wall profile (the node polyline from the channel edge
 * to the crest, in absolute y). For a terrain vertex that belongs to another channel section:
 *   - inside this channel's footprint (|u| <= hw)  -> capped to the water surface minus 0.45 m,
 *   - inside this channel's face zone (hw < |u| <= hw + crest distance) -> capped to this channel's face height
 *     at that distance (the highest crossing, so overhang ledges stay).
 * That is "union of land masses minus channels": a plateau that crosses over a lower channel gets a clean gorge cut
 * instead of covering the water, with no shards because the cap follows a real, finely sampled face.
 * Segments of the vertex's own channel section (same branch within OWN_REACH of s) and tunnel segments are ignored, except
 * that a style may ask for a tunnel's AIR (water to roof) to be kept free of the WALLS of other sections (`air` below).
 */
import { wrapDelta } from '../../../core/math';
import type { BranchStations } from './stations';

const CELL = 32;
/** Same-branch segments closer than this (along s) are the vertex's own channel: ignored for footprint tests... */
const OWN_FOOT = 24;
/** ...and than this for face-zone trenching (the neighbouring rows of the same wall). */
const OWN_FACE = 90;
/** A point counts as inside a channel footprint only when this far inside the edge (the wall's own base sits ON the edge). */
const INSET = 0.6;
/** Only the first few metres of another channel's wall (its base) trench neighbouring terrain; further out terrain is left alone and the surfaces simply intersect. */
const FACE_REACH = 8;
const CLEAR = 0.45;
/** A channel whose water is this much above another's, over its footprint, is a stacked layer (aqueduct, conduit turn): its FLOOR is exempt. */
const STACK = 2.5;
/**
 * Per footprint segment, `reach` holds REACH_STRIDE numbers: the xz box outside which footprintHit can never answer true
 * (min x, max x, min z, max z) and the height at or below which it cannot either.
 */
const REACH_STRIDE = 5;

export interface SideProfiles {
  /** rows * K: final lateral distance from the channel edge (after curvature compression) and absolute y. */
  d: Float32Array;
  y: Float32Array;
}

export interface BranchProfiles {
  branch: number;
  stations: BranchStations;
  K: number;
  /** Number of leading nodes forming the face (0..crestCol inclusive). */
  faceNodes: number;
  /** side -1 at [0], +1 at [1]. */
  sides: [SideProfiles, SideProfiles];
}

export class FaceIndex {
  /** Segments by cell: face zone reach (hw + crest distance) and footprint reach (hw) respectively. */
  private readonly cells = new Map<number, number[]>();
  private readonly footCells = new Map<number, number[]>();
  /** One table per branch, indexed by segment: a cheap, conservative reject that spares footprintHit most of its work. */
  private readonly reach: Float64Array[] = [];
  /**
   * Per branch and segment: for a tunnel segment whose style protects its air, the height of that air above the water (m), else
   * 0. Such a segment answers footprintHit only for `air` queries and only below its roof; it never trenches (no face zone).
   */
  private readonly air: Float64Array[] = [];

  /** `airTop(t)`: height above the water (m) of the air of layout tunnel `t` that other sections' walls must not stand in; 0 or absent = none. */
  constructor(
    private readonly branches: readonly BranchProfiles[], omit?: (branch: number, s: number) => boolean,
    airTop?: (tunnel: number) => number,
  ) {
    for (let b = 0; b < branches.length; b++) {
      const bp = branches[b]!;
      const rows = bp.stations.rows;
      const K = bp.K;
      const reach = new Float64Array(Math.max(0, rows.length - 1) * REACH_STRIDE);
      this.reach.push(reach);
      const air = new Float64Array(Math.max(0, rows.length - 1));
      this.air.push(air);
      for (let i = 0; i + 1 < rows.length; i++) {
        const a = rows[i]!;
        const c = rows[i + 1]!;
        const inTunnel = a.tunnel >= 0 && c.tunnel >= 0;
        const top = inTunnel && airTop && a.tunnel === c.tunnel ? airTop(a.tunnel) : 0;
        if (inTunnel && !(top > 0)) continue;
        if (omit && (omit(bp.branch, a.s) || omit(bp.branch, c.s))) continue; // rows that are not built have no footprint
        air[i] = inTunnel ? top : 0;
        let face = 0;
        for (let side = 0; side < 2; side++) {
          const sd = bp.sides[side]!;
          for (const r of [i, i + 1]) face = Math.max(face, sd.d[r * K + bp.faceNodes - 1]!);
        }
        const reg = (map: Map<number, number[]>, r: number): void => {
          const x0 = Math.floor((Math.min(a.cx, c.cx) - r) / CELL);
          const x1 = Math.floor((Math.max(a.cx, c.cx) + r) / CELL);
          const z0 = Math.floor((Math.min(a.cz, c.cz) - r) / CELL);
          const z1 = Math.floor((Math.max(a.cz, c.cz) + r) / CELL);
          for (let ix = x0; ix <= x1; ix++) {
            for (let iz = z0; iz <= z1; iz++) {
              const key = (ix + 4096) * 8192 + (iz + 4096);
              let list = map.get(key);
              if (!list) map.set(key, (list = []));
              list.push(b * 1048576 + i);
            }
          }
        };
        const hwMax = Math.max(a.hw, c.hw);
        if (!inTunnel) reg(this.cells, hwMax + face + 2);
        reg(this.footCells, hwMax + 2);
        // A hit needs |u| <= hw - INSET and an along-track miss of at most 3 m, so the point is within this radius of the
        // segment, and above the lowest water that part of the cross-section can have (1 mm of slack for rounding).
        const uMax = Math.max(0, hwMax - INSET);
        const radius = Math.hypot(uMax, 3) + 0.001;
        const o = i * REACH_STRIDE;
        reach[o] = Math.min(a.cx, c.cx) - radius;
        reach[o + 1] = Math.max(a.cx, c.cx) + radius;
        reach[o + 2] = Math.min(a.cz, c.cz) - radius;
        reach[o + 3] = Math.max(a.cz, c.cz) + radius;
        reach[o + 4] = Math.min(a.cy, c.cy) - uMax * Math.max(Math.abs(a.bankTan), Math.abs(c.bankTan)) - CLEAR + 0.02 - 0.001;
      }
    }
  }

  /** Highest crossing of the face polyline of one row at lateral distance `dist`, or NaN when out of range. */
  private faceY(bp: BranchProfiles, side: number, row: number, dist: number): number {
    const K = bp.K;
    const sd = bp.sides[side]!;
    let best = NaN;
    const o = row * K;
    if (dist > sd.d[o + bp.faceNodes - 1]! + 0.5) return NaN;
    for (let k = 1; k < bp.faceNodes; k++) {
      const d0 = sd.d[o + k - 1]!;
      const d1 = sd.d[o + k]!;
      const lo = d0 < d1 ? d0 : d1;
      const hi = d0 < d1 ? d1 : d0;
      if (dist < lo || dist > hi) continue;
      const t = hi - lo > 1e-6 ? (dist - d0) / (d1 - d0) : 0;
      const y = sd.y[o + k - 1]! + (sd.y[o + k]! - sd.y[o + k - 1]!) * t;
      if (!(y <= best)) best = y;
    }
    return best;
  }

  /**
   * Cheap pre-test before dense sampling: can footprintHit answer true for ANY point of the xz box at heights up to
   * `yMax`, asked on behalf of section (ownBranch, ownS)? False means every sample would miss, so none need be taken.
   */
  footprintReaches(x0: number, x1: number, z0: number, z1: number, yMax: number, ownBranch: number, ownS: number, air = false): boolean {
    const ix0 = Math.floor(x0 / CELL);
    const ix1 = Math.floor(x1 / CELL);
    const iz0 = Math.floor(z0 / CELL);
    const iz1 = Math.floor(z1 / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const list = this.footCells.get((ix + 4096) * 8192 + (iz + 4096));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const ref = list[k]!;
          const b = Math.floor(ref / 1048576);
          const i = ref - b * 1048576;
          if (!air && this.air[b]![i]! > 0) continue;
          const box = this.reach[b]!;
          const o = i * REACH_STRIDE;
          if (x1 < box[o]! || x0 > box[o + 1]! || z1 < box[o + 2]! || z0 > box[o + 3]! || yMax <= box[o + 4]!) continue;
          if (b === ownBranch) {
            // a segment wholly within OWN_FOOT of the asking section is ignored by footprintHit wherever on it a point lands
            const bp = this.branches[b]!;
            const a = bp.stations.rows[i]!;
            const c = bp.stations.rows[i + 1]!;
            const da = bp.stations.closed ? Math.abs(wrapDelta(a.s, ownS, bp.stations.length)) : Math.abs(a.s - ownS);
            const dc = bp.stations.closed ? Math.abs(wrapDelta(c.s, ownS, bp.stations.length)) : Math.abs(c.s - ownS);
            if (da < OWN_FOOT && dc < OWN_FOOT && Math.abs(c.s - a.s) < OWN_FOOT) continue;
          }
          return true;
        }
      }
    }
    return false;
  }

  /**
   * True when (x, y, z) lies inside the footprint (|u| <= hw) of ANOTHER channel section and above that channel's
   * water (minus the clearance): terrain there would stand in someone else's water. With `air` the protected air of a tunnel
   * counts too (its water up to its roof) for the terrain of channels BELOW that water: a cliff that climbs through a cave.
   */
  footprintHit(x: number, y: number, z: number, ownBranch: number, ownS: number, ownWater: number, layered: boolean, air = false): boolean {
    const list = this.footCells.get((Math.floor(x / CELL) + 4096) * 8192 + (Math.floor(z / CELL) + 4096));
    if (!list) return false;
    for (let k = 0; k < list.length; k++) {
      const ref = list[k]!;
      const b = Math.floor(ref / 1048576);
      const i = ref - b * 1048576;
      const top = this.air[b]![i]!;
      if (top > 0 && !air) continue;
      const box = this.reach[b]!;
      const o = i * REACH_STRIDE;
      if (x < box[o]! || x > box[o + 1]! || z < box[o + 2]! || z > box[o + 3]! || y <= box[o + 4]!) continue;
      const bp = this.branches[b]!;
      const rows = bp.stations.rows;
      const a = rows[i]!;
      const c = rows[i + 1]!;
      const abx = c.cx - a.cx;
      const abz = c.cz - a.cz;
      const len2 = abx * abx + abz * abz;
      const t = len2 > 1e-9 ? Math.min(1, Math.max(0, ((x - a.cx) * abx + (z - a.cz) * abz) / len2)) : 0;
      const dx = x - (a.cx + abx * t);
      const dz = z - (a.cz + abz * t);
      const rx = a.rx + (c.rx - a.rx) * t;
      const rz = a.rz + (c.rz - a.rz) * t;
      const rl = Math.hypot(rx, rz) || 1;
      const u = (dx * rx + dz * rz) / rl;
      // beyond the first / last row of an OPEN branch there is no channel (an alt line's head): 0.6 m of slack instead of 3 m,
      // so the head wall of such a channel is not mistaken for standing in its water
      const open = !bp.stations.closed && ((i === 0 && t <= 0) || (i + 2 >= rows.length && t >= 1));
      if (dx * dx + dz * dz - u * u > (open ? 0.36 : 9)) continue;
      const hw = a.hw + (c.hw - a.hw) * t;
      if (Math.abs(u) > hw - INSET) continue;
      if (b === ownBranch) {
        const s = a.s + (c.s - a.s) * t;
        const dd = bp.stations.closed ? Math.abs(wrapDelta(s, ownS, bp.stations.length)) : Math.abs(s - ownS);
        if (dd < OWN_FOOT) continue;
      }
      const yw = a.cy + (c.cy - a.cy) * t + u * (a.bankTan + (c.bankTan - a.bankTan) * t);
      // a tunnel's air is protected from walls climbing out of a LOWER channel (a canyon under the cave): above the roof it is the land
      // over the cave, and a channel at or above the cave's water is the one the cave passes under, whose bank is left whole
      if (top > 0 && (y > yw + top || ownWater >= yw)) continue;
      if (layered && ownWater > yw + STACK) continue; // the floor of a channel stacked above that one
      if (y > yw - CLEAR + 0.02) return true;
    }
    return false;
  }

  /** Terrain vertices of WALLS only (floors of stacked channels are exempt and never pass through here). */
  limit(x: number, y: number, z: number, ownBranch: number, ownS: number): number {
    const list = this.cells.get((Math.floor(x / CELL) + 4096) * 8192 + (Math.floor(z / CELL) + 4096));
    if (!list) return y;
    let out = y;
    for (let k = 0; k < list.length; k++) {
      const ref = list[k]!;
      const b = Math.floor(ref / 1048576);
      const i = ref - b * 1048576;
      const bp = this.branches[b]!;
      const rows = bp.stations.rows;
      const a = rows[i]!;
      const c = rows[i + 1]!;
      const abx = c.cx - a.cx;
      const abz = c.cz - a.cz;
      const len2 = abx * abx + abz * abz;
      const t = len2 > 1e-9 ? Math.min(1, Math.max(0, ((x - a.cx) * abx + (z - a.cz) * abz) / len2)) : 0;
      const dx = x - (a.cx + abx * t);
      const dz = z - (a.cz + abz * t);
      const rx = a.rx + (c.rx - a.rx) * t;
      const rz = a.rz + (c.rz - a.rz) * t;
      const rl = Math.hypot(rx, rz) || 1;
      const u = (dx * rx + dz * rz) / rl;
      const along2 = dx * dx + dz * dz - u * u;
      if (along2 > 9) continue;
      const s = a.s + (c.s - a.s) * t;
      const dOwn = b === ownBranch
        ? (bp.stations.closed ? Math.abs(wrapDelta(s, ownS, bp.stations.length)) : Math.abs(s - ownS))
        : 1e9;
      const hw = a.hw + (c.hw - a.hw) * t;
      const au = Math.abs(u);
      if (au <= hw - INSET) {
        if (dOwn < OWN_FOOT) continue;
        const yw = a.cy + (c.cy - a.cy) * t + u * (a.bankTan + (c.bankTan - a.bankTan) * t);
        const allowed = yw - CLEAR;
        if (out > allowed) out = allowed;
        continue;
      }
      if (au <= hw) continue; // the sliver between the inset and the edge belongs to the wall base itself
      if (dOwn < OWN_FACE) continue;
      if (au - hw > FACE_REACH) continue;
      const side = u < 0 ? 0 : 1;
      const dist = au - hw;
      const y0 = this.faceY(bp, side, i, dist);
      const y1 = this.faceY(bp, side, i + 1, dist);
      let fy = NaN;
      if (y0 === y0 && y1 === y1) fy = y0 + (y1 - y0) * t;
      else if (y0 === y0) fy = y0;
      else if (y1 === y1) fy = y1;
      if (fy === fy && out > fy) out = fy;
    }
    return out;
  }
}
