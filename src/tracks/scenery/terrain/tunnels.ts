/**
 * Tunnel shells for every `layout.tunnels` entry.
 *
 * The seabed is the generic channel floor (kept in tunnel rows, with the tunnel's floor material); this pass adds
 * the walls and roof as ONE inward-facing grid per tunnel: rows = the branch stations inside the tunnel (the
 * range starts/ends exactly at s0/s1), columns = the interior outline from the left floor edge, up the wall to
 * the waterline, over the vault/pipe/cave roof and back down on the right.
 *
 *   'vault'  straight walls to the spring line, elliptical vault to the crown (poured intake concrete)
 *   'round'  circular pipe through the two waterline feet and the crown (steel penstock, concrete conduit)
 *   'rock'   the vault with outward-only noise (limestone cave: irregular ceiling, never below the nominal height)
 *
 * Walls start exactly at |u| = halfWidth, so the shell continues the channel's hard wall. Portal lips are flat
 * annular faces at both ends (skipped where two tunnels of the same branch touch, e.g. conduit into intake).
 * `TunnelShellInfo` (ctx.terrain.tunnels) lets sector modules hang ribs, strip lights and portal frames on the same
 * outline.
 */
import { clamp } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackSample, TunnelDef } from '../../../core/types';
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import type { TunnelShellInfo } from './api';
import type { FaceIndex } from './carve';
import { floorEdgeDepth } from './channel';
import type { Emitter } from './emit';
import { segmentRows, terrainChunkKey } from './emit';
import type { TerrainModel } from './model';
import type { BranchStations, Station } from './stations';
import { waterAt } from './stations';
import type { FloorSpec, TerrainStyle, TunnelStyle } from './styleTypes';

interface Frame { cx: number; cy: number; cz: number; rx: number; rz: number; hw: number; bankTan: number; depth: number }

const frameOf = (s: TrackSample | Station): Frame => ({
  cx: s.cx, cy: s.cy, cz: s.cz, rx: s.rx, rz: s.rz, hw: 'halfWidth' in s ? s.halfWidth : s.hw, bankTan: s.bankTan, depth: s.depth,
});

const waterAtF = (f: Frame, u: number): number => {
  const c = u < -f.hw ? -f.hw : u > f.hw ? f.hw : u;
  return f.cy + c * f.bankTan;
};

/** Local interior outline (u, h above the water at u): foot-to-foot over the crown, t in [0, 1]. */
function upperUH(ts: TunnelStyle, H: number, hw: number, t: number, out: { u: number; h: number }): void {
  if (ts.shape === 'round') {
    const R = (hw * hw + H * H) / (2 * H);
    const cy = H - R;
    const beta = Math.atan2(-cy, hw);
    const thetaL = Math.PI - beta;
    const th = thetaL - (thetaL - beta) * t;
    out.u = R * Math.cos(th);
    out.h = cy + R * Math.sin(th);
    return;
  }
  const hs = clamp(ts.spring * H, 1, H - 2);
  const b = H - hs;
  if (t < 0.1) { out.u = -hw; out.h = (t / 0.1) * hs; return; }
  if (t > 0.9) { out.u = hw; out.h = ((1 - t) / 0.1) * hs; return; }
  const phi = (Math.PI * (t - 0.1)) / 0.8;
  out.u = -hw * Math.cos(phi);
  out.h = hs + b * Math.sin(phi);
}

const _uh = { u: 0, h: 0 };

/** World-space point of the interior outline at parameter t (including rock noise), written to out[o..o+2]. */
function outlinePoint(ts: TunnelStyle, H: number, f: Frame, t: number, out: ArrayLike<number> & { [i: number]: number }, o: number): void {
  upperUH(ts, H, f.hw, t, _uh);
  let u = _uh.u;
  let h = _uh.h;
  let x = f.cx + f.rx * u;
  let z = f.cz + f.rz * u;
  if (ts.shape === 'rock' && ts.rough > 0) {
    const y0 = waterAtF(f, u) + h;
    const n = fbm3(x * 0.06, y0 * 0.07, z * 0.06, 3) * 0.7 + fbm3(x * 0.21 + 9, y0 * 0.23, z * 0.21 - 4, 2) * 0.3;
    const amp = ts.rough * clamp((n - 0.28) / 0.5, 0, 1.2);
    // push outward from the cave axis (about a third up the wall)
    const hc = H * 0.35;
    let dx = u;
    let dy = h - hc;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    // fade at the feet so the wall still starts at the channel edge
    const foot = clamp(h / 3, 0, 1);
    u += dx * amp * foot;
    h += dy * amp * foot;
    x = f.cx + f.rx * u;
    z = f.cz + f.rz * u;
  }
  out[o] = x;
  out[o + 1] = waterAtF(f, u) + h;
  out[o + 2] = z;
}

class Shell implements TunnelShellInfo {
  readonly springH: number;
  readonly material: TunnelStyle['material'];
  private readonly sample = createTrackSample();
  constructor(
    readonly index: number, readonly def: TunnelDef, private readonly ts: TunnelStyle,
    private readonly ctx: BuildContext,
  ) {
    this.springH = clamp(ts.spring * def.height, 1, def.height - 2);
    this.material = ts.material;
  }

  private at(s: number): Frame {
    this.ctx.spline.sampleAt(this.def.branch, s, 0, this.sample);
    return frameOf(this.sample);
  }

  halfWidthAt(s: number): number {
    this.ctx.spline.sampleAt(this.def.branch, s, 0, this.sample);
    return this.sample.halfWidth;
  }

  roofHeightAt(s: number, u = 0): number {
    const f = this.at(s);
    const n = 64;
    const tmp = [0, 0, 0];
    let prevU = -f.hw;
    let prevH = 0;
    let best = 0;
    for (let i = 0; i <= n; i++) {
      outlinePoint(this.ts, this.def.height, f, i / n, tmp, 0);
      const uu = (tmp[0]! - f.cx) * f.rx + (tmp[2]! - f.cz) * f.rz;
      const hh = tmp[1]! - waterAtF(f, uu);
      if (i > 0 && ((prevU <= u && uu >= u) || (prevU >= u && uu <= u))) {
        const k = uu !== prevU ? (u - prevU) / (uu - prevU) : 0;
        best = Math.max(best, prevH + (hh - prevH) * k);
      }
      prevU = uu; prevH = hh;
    }
    return best;
  }

  outline(s: number, n: number, out: number[] | Float32Array): void {
    const f = this.at(s);
    for (let i = 0; i <= n; i++) outlinePoint(this.ts, this.def.height, f, i / n, out, i * 3);
  }
}

/** Exterior skin thickness (m) around shells that ask for it (caves). */
const SKIN_T = 3.5;

function inTri2(x: number, z: number, ax: number, az: number, bx: number, bz: number, cx: number, cz: number): boolean {
  const d1 = (x - bx) * (az - bz) - (ax - bx) * (z - bz);
  const d2 = (x - cx) * (bz - cz) - (bx - cx) * (z - cz);
  const d3 = (x - ax) * (cz - az) - (cx - ax) * (z - az);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/** Number of outline columns per quality (upper outline + the two underwater wall points). */
const outlineCols = (detail: number): number => 2 * Math.round(10 + 14 * detail) + 1;

export function buildTunnels(
  ctx: BuildContext, model: TerrainModel, style: TerrainStyle, stations: readonly BranchStations[], emitter: Emitter,
  floorSpecs: ReadonlyMap<number, FloorSpec[]>, land: (x: number, z: number) => number, faces: FaceIndex,
): void {
  const shells = model.tunnels as TunnelShellInfo[];
  const nU = outlineCols(ctx.q.detail); // upper outline points
  const cols = nU + 2;
  ctx.layout.tunnels.forEach((def, ti) => {
    const ts = style.tunnel(def, ti);
    shells.push(new Shell(ti, def, ts, ctx));
    if (ts.custom) return; // drawn by a sector module
    const bs = stations[def.branch];
    if (!bs) return;
    const rows = bs.rows;
    let r0 = -1;
    let r1 = -1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]!.tunnel === ti) { if (r0 < 0) r0 = i; r1 = i; }
    }
    if (r0 < 0 || r1 <= r0) return;
    const R = r1 - r0 + 1;
    const pts = new Float32Array(R * cols * 3);
    const wys = new Float32Array(R * cols);
    const tmp = new Float32Array(3);
    for (let i = 0; i < R; i++) {
      const st = rows[r0 + i]!;
      const f = frameOf(st);
      const spec = floorSpecs.get(def.branch)?.[r0 + i];
      const fe = spec ? floorEdgeDepth(st, spec) : st.depth * 0.6;
      const base = i * cols;
      // left floor-edge point, upper outline, right floor-edge point
      for (let c = 0; c < cols; c++) {
        let x: number; let y: number; let z: number;
        if (c === 0) {
          x = st.cx - st.rx * st.hw; z = st.cz - st.rz * st.hw; y = waterAt(st, -st.hw) - fe;
        } else if (c === cols - 1) {
          x = st.cx + st.rx * st.hw; z = st.cz + st.rz * st.hw; y = waterAt(st, st.hw) - fe;
        } else {
          outlinePoint(ts, def.height, f, (c - 1) / (nU - 1), tmp, 0);
          x = tmp[0]!; y = tmp[1]!; z = tmp[2]!;
        }
        const o = (base + c) * 3;
        pts[o] = x; pts[o + 1] = y; pts[o + 2] = z;
        wys[base + c] = waterAt(st, (x - st.cx) * st.rx + (z - st.cz) * st.rz);
      }
    }
    const chunkOf = (i: number): number => terrainChunkKey(rows[r0 + i]!.cx, rows[r0 + i]!.cz);
    // skylights: roof quads inside the hole are omitted, then a funnel shaft rises from the exact hole rim to the clifftop
    const sky = model.skylights.filter((k) => k.tunnel === ti);
    const omitted = new Set<number>();
    const loops: Array<{ k: (typeof sky)[number]; verts: number[] }> = [];
    for (const k of sky) {
      const mine = new Set<number>();
      const roofMin = (rs: Station): number => waterAt(rs, 0) + def.height * 0.5;
      let nearest = -1;
      let nearestD = Infinity;
      for (let i = 0; i + 1 < R; i++) {
        const rs = rows[r0 + i]!;
        if (Math.hypot(rs.cx - k.x, rs.cz - k.z) > k.radius + 30) continue;
        for (let c = 0; c + 1 < cols; c++) {
          const o0 = (i * cols + c) * 3;
          const o1 = (i * cols + c + 1) * 3;
          const o2 = ((i + 1) * cols + c) * 3;
          const o3 = ((i + 1) * cols + c + 1) * 3;
          const qy = (pts[o0 + 1]! + pts[o3 + 1]!) / 2;
          if (qy <= roofMin(rs)) continue;
          const qx = (pts[o0]! + pts[o3]!) / 2;
          const qz = (pts[o0 + 2]! + pts[o3 + 2]!) / 2;
          const dc = Math.hypot(qx - k.x, qz - k.z);
          if (dc < nearestD) { nearestD = dc; nearest = i * (cols - 1) + c; }
          // the quad belongs to the hole when its centre or any corner is inside the circle, or it covers the axis:
          // coarse quads (low quality) still get a hole, a slightly larger one
          let inside = dc < k.radius;
          for (const o of [o0, o1, o2, o3]) if (Math.hypot(pts[o]! - k.x, pts[o + 2]! - k.z) < k.radius) inside = true;
          if (!inside) {
            inside = inTri2(k.x, k.z, pts[o0]!, pts[o0 + 2]!, pts[o1]!, pts[o1 + 2]!, pts[o2]!, pts[o2 + 2]!) ||
              inTri2(k.x, k.z, pts[o1]!, pts[o1 + 2]!, pts[o3]!, pts[o3 + 2]!, pts[o2]!, pts[o2 + 2]!);
          }
          if (inside) mine.add(i * (cols - 1) + c);
        }
      }
      if (mine.size === 0 && nearest >= 0) mine.add(nearest);
      if (mine.size === 0) continue;
      const edgeVerts = new Set<number>();
      for (const id of mine) {
        const i = Math.floor(id / (cols - 1));
        const c = id - i * (cols - 1);
        const nb = (ii: number, cc: number): boolean => mine.has(ii * (cols - 1) + cc);
        if (!nb(i - 1, c)) { edgeVerts.add(i * cols + c); edgeVerts.add(i * cols + c + 1); }
        if (!nb(i + 1, c)) { edgeVerts.add((i + 1) * cols + c); edgeVerts.add((i + 1) * cols + c + 1); }
        if (c === 0 || !nb(i, c - 1)) { edgeVerts.add(i * cols + c); edgeVerts.add((i + 1) * cols + c); }
        if (c === cols - 2 || !nb(i, c + 1)) { edgeVerts.add(i * cols + c + 1); edgeVerts.add((i + 1) * cols + c + 1); }
        omitted.add(id);
      }
      loops.push({ k, verts: [...edgeVerts] });
    }
    // ADDITIVE: a doorway through the shell (TerrainStyle.shellOpen): the quads centred in it are left out
    const doorway = (r: number, c: number, grid: Float32Array, n: number): boolean => {
      if (!style.shellOpen) return false;
      const a = (r * n + c) * 3; const d = ((r + 1) * n + c + 1) * 3;
      return style.shellOpen((grid[a]! + grid[d]!) / 2, (grid[a + 1]! + grid[d + 1]!) / 2, (grid[a + 2]! + grid[d + 2]!) / 2);
    };
    const skipHole = omitted.size > 0 || style.shellOpen ? (r: number, c: number): boolean => omitted.has(r * (cols - 1) + c) || doorway(r, c, pts, cols) : undefined;
    for (const [a, b] of segmentRows(R, () => 0, (i) => rows[r0 + i]!.s, chunkOf, 240)) {
      const mid = rows[r0 + ((a + b) >> 1)]!;
      emitter.add({ rows: R, cols, pts, wys }, {
        r0: a, r1: b, c0: 0, c1: cols - 1, flip: true, kind: ts.material, cx: mid.cx, cz: mid.cz, label: `shell t${ti}`, cover: false,
        ...(skipHole ? { skip: skipHole } : {}),
      });
    }
    // exterior skin: the shell pushed outward by SKIN_T (every second outline column), facing out, so the cave reads
    // as enclosed rock from above and from gaps in the cliff; skylight mouths stay open, the portal opening stays free
    const skin = ts.exterior;
    let skinTop: Float32Array | null = null;
    const outDir = (st: Station, i: number, c: number, o: number, out: [number, number]): void => {
      const dxr = (pts[o]! - st.cx) * st.rx + (pts[o + 2]! - st.cz) * st.rz;
      let nu = dxr;
      let nh = pts[o + 1]! - (waterAt(st, 0) + def.height * 0.4);
      if (c === 0 || c === cols - 1) { nu = Math.sign(dxr); nh = -0.2; }
      const l = Math.hypot(nu, nh) || 1;
      out[0] = nu / l; out[1] = nh / l;
      void i;
    };
    const dir: [number, number] = [0, 0];
    if (skin) {
      const sc: number[] = [];
      for (let c = 0; c < cols; c += 2) sc.push(c);
      if (sc[sc.length - 1] !== cols - 1) sc.push(cols - 1);
      const nc = sc.length;
      skinTop = new Float32Array(R * nc * 3);
      for (let i = 0; i < R; i++) {
        const st = rows[r0 + i]!;
        for (let j = 0; j < nc; j++) {
          const c = sc[j]!;
          const o = (i * cols + c) * 3;
          outDir(st, i, c, o, dir);
          const q = (i * nc + j) * 3;
          skinTop[q] = pts[o]! + st.rx * dir[0] * SKIN_T;
          skinTop[q + 1] = pts[o + 1]! + dir[1] * SKIN_T;
          skinTop[q + 2] = pts[o + 2]! + st.rz * dir[0] * SKIN_T;
        }
      }
      const sw2 = new Float32Array(R * nc).fill(-1000);
      const skinSkip = (r: number, c: number): boolean => {
        if (doorway(r, c, skinTop!, nc)) return true;
        // never stand in another channel's water (the cave mouth sits on the edge of the lagoon)
        {
          const st = rows[r0 + r]!;
          const q = [(r * nc + c) * 3, (r * nc + c + 1) * 3, ((r + 1) * nc + c) * 3, ((r + 1) * nc + c + 1) * 3];
          let cx = 0; let cy = 0; let cz = 0;
          let exposed = false;
          for (const o of q) {
            const x = skinTop![o]!; const y = skinTop![o + 1]!; const z = skinTop![o + 2]!;
            cx += x / 4; cy += y / 4; cz += z / 4;
            if (faces.footprintHit(x, y, z, def.branch, st.s, st.cy, ts.stacked === true)) return true;
            // a stacked tube (the penstock) runs inside the land for most of its length: where the ribbons already put ground over
            // the skin it is hidden, so only the stretches in the open (over the chute, in the gorge) get one
            if (!exposed && !(emitter.groundBelow(x, z, 1e5) > y + 1.5)) exposed = true;
          }
          if (ts.stacked === true && !exposed) return true;
          if (faces.footprintHit(cx, cy, cz, def.branch, st.s, st.cy, ts.stacked === true)) return true;
        }
        // skylights: the skin leaves open exactly what the shell roof leaves open (skin column j spans shell columns 2j..2j+2)
        if (omitted.size === 0) return false;
        const c0s = sc[c]!;
        const c1s = sc[c + 1]!;
        for (let cc = c0s; cc < c1s; cc++) if (omitted.has(r * (cols - 1) + cc)) return true;
        return false;
      };
      for (const [a, b] of segmentRows(R, () => 0, (i) => rows[r0 + i]!.s, chunkOf, 240)) {
        const mid = rows[r0 + ((a + b) >> 1)]!;
        emitter.add({ rows: R, cols: nc, pts: skinTop, wys: sw2 }, {
          r0: a, r1: b, c0: 0, c1: nc - 1, flip: false, kind: ts.skinMaterial ?? ts.material, cx: mid.cx, cz: mid.cz, label: `skin t${ti}`, cover: false,
          skip: skinSkip,
        });
      }
    }
    for (const { k, verts } of loops) {
      verts.sort((p, q) => {
        const ap = Math.atan2(pts[p * 3 + 2]! - k.z, pts[p * 3]! - k.x);
        const aq = Math.atan2(pts[q * 3 + 2]! - k.z, pts[q * 3]! - k.x);
        return ap - aq;
      });
      const n = verts.length;
      if (n < 3) continue;
      let yRoof = -Infinity;
      let rhoMax = 0;
      for (const v of verts) {
        yRoof = Math.max(yRoof, pts[v * 3 + 1]!);
        rhoMax = Math.max(rhoMax, Math.hypot(pts[v * 3]! - k.x, pts[v * 3 + 2]! - k.z));
      }
      k.yRoof = yRoof;
      // mouth radius at the clifftop: a funnel (2.4 x the hole, never smaller than 1.35 x the actual rim), capped so the
      // ribbon quads that leave the shaft top open (channel.ts uses 3.4 x radius + 3) always contain it
      const mouth = Math.min(k.radius * 3.4 + 2, Math.max(k.radius * 2.4, rhoMax * 1.35));
      k.mouth = mouth;
      // clifftop: the highest surface around the mouth (ribbons above the roof, island fill), never a stub
      let top = -Infinity;
      const ring = mouth + 6;
      for (let a = 0; a < 12; a++) {
        const g = model.ground.heightAt(k.x + Math.cos(a * 0.5236) * ring, k.z + Math.sin(a * 0.5236) * ring);
        if (g > yRoof + 2 && g > top) top = g;
      }
      if (style.fill) top = Math.max(top, land(k.x, k.z));
      if (!(top > yRoof + 8)) top = yRoof + 14;
      k.yTop = top + 0.4;
      const rowsN = 7;
      const sp = new Float32Array(rowsN * (n + 1) * 3);
      const sw = new Float32Array(rowsN * (n + 1)).fill(-1000);
      for (let j = 0; j <= n; j++) {
        const v = verts[j % n]!;
        const vx = pts[v * 3]!; const vy = pts[v * 3 + 1]!; const vz = pts[v * 3 + 2]!;
        const th = Math.atan2(vz - k.z, vx - k.x);
        const rho = Math.hypot(vx - k.x, vz - k.z);
        for (let r = 0; r < rowsN; r++) {
          const t = r / (rowsN - 1);
          // starts EXACTLY on the hole rim (t = 0) and only goes up and outward from there, so nothing hangs below the roof
          const rr = rho + (mouth - rho) * Math.pow(t, 1.5);
          const wob = r === 0 ? 0 : (fbm3(vx * 0.2 + r, vy * 0.2, vz * 0.2, 2) - 0.5) * 1.4 * Math.sin(Math.PI * t * 0.9);
          const o = (r * (n + 1) + j) * 3;
          sp[o] = k.x + Math.cos(th) * (rr + wob);
          sp[o + 1] = vy + (k.yTop - vy) * t;
          sp[o + 2] = k.z + Math.sin(th) * (rr + wob);
        }
      }
      emitter.add({ rows: rowsN, cols: n + 1, pts: sp, wys: sw }, {
        r0: 0, r1: rowsN - 1, c0: 0, c1: n, flip: false, kind: ts.material, cx: k.x, cz: k.z, label: `skylight t${ti}`, cover: false, closed: true,
      });
    }
    // portal lips: a flat annulus around the opening at each end, unless another tunnel of the branch continues there
    const touches = (s: number): boolean =>
      ctx.layout.tunnels.some((o, k) => k !== ti && o.branch === def.branch && (Math.abs(o.s0 - s) < 30 || Math.abs(o.s1 - s) < 30));
    for (const end of [0, 1] as const) {
      const s = end === 0 ? def.s0 : def.s1;
      if (touches(s)) continue;
      const i = end === 0 ? 0 : R - 1;
      const st = rows[r0 + i]!;
      const lip = new Float32Array(2 * cols * 3);
      const lipW = skin ? SKIN_T : 1.8;
      for (let c = 0; c < cols; c++) {
        const o = (i * cols + c) * 3;
        // outward direction = from the opening centre (u = 0, a third up the wall) through the outline point
        const px = pts[o]!; const py = pts[o + 1]!; const pz = pts[o + 2]!;
        const cyc = waterAt(st, 0) + def.height * 0.4;
        const dxr = ((px - st.cx) * st.rx + (pz - st.cz) * st.rz);
        let nu = dxr;
        let nh = py - cyc;
        if (c === 0 || c === cols - 1) { nu = Math.sign(dxr); nh = -0.2; }
        const l = Math.hypot(nu, nh) || 1;
        nu /= l; nh /= l;
        lip[c * 3] = px; lip[c * 3 + 1] = py; lip[c * 3 + 2] = pz;
        const q = (cols + c) * 3;
        lip[q] = px + st.rx * nu * lipW; lip[q + 1] = py + nh * lipW; lip[q + 2] = pz + st.rz * nu * lipW;
      }
      const lw = new Float32Array(2 * cols).fill(wys[i * cols + (cols >> 1)]!);
      emitter.add({ rows: 2, cols, pts: lip, wys: lw }, {
        r0: 0, r1: 1, c0: 0, c1: cols - 1, flip: end === 1, kind: ts.skinMaterial ?? ts.material, cx: st.cx, cz: st.cz, ground: false, cover: false,
      });
    }
    // register the roof in the ground index through the emitter (done above); nothing else to do
  });
}
