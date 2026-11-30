/**
 * Far field: what closes the world beyond the channel ribbons.
 *
 *  - style.fill (Ironvale): the style's land function meshed as one continuous heightfield over the whole region
 *    (rolling plateau near the course, mountains rising with distance) so the infinite horizon ocean is never seen
 *    inside the canyon. Vertices that lie under ribbon coverage are dropped 3.5 m below the ribbon surface and cells
 *    that are completely covered are omitted, so the fill meets the ribbons' far ends without cracks or z-fighting.
 *  - otherwise (Solaris): low-poly sea stacks and islands scattered 500 m - 3 km from the course.
 * Everything goes into ONE builder per material (a fixed kit chunk) so it costs a draw call or two, not one per chunk.
 */
import * as THREE from 'three/webgpu';
import { clamp, smoothstep } from '../../../core/math';
import { fbm3, ridged3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import type { DistanceField } from './distField';
import type { TerrainModel } from './model';
import type { TerrainStyle } from './styleTypes';

export interface FarFieldInfo { triangles: number; islands: number }

export function buildFarField(ctx: BuildContext, model: TerrainModel, style: TerrainStyle, dist: DistanceField): FarFieldInfo {
  let triangles = 0;
  if (style.fill) triangles += buildLandFill(ctx, model, style, dist);
  if (style.backdrop.kind === 'islands' && style.backdrop.count > 0) {
    const isl = buildIslands(ctx, model, style, dist);
    return { triangles: triangles + isl.triangles, islands: isl.islands };
  }
  return { triangles, islands: 0 };
}

function buildLandFill(ctx: BuildContext, model: TerrainModel, style: TerrainStyle, dist: DistanceField): number {
  const mc = ctx.q.quality === 'ultra' ? 48 : ctx.q.quality === 'high' ? 56 : ctx.q.quality === 'medium' ? 72 : 96;
  const x0 = dist.x0;
  const z0 = dist.z0;
  const cols = Math.floor(((dist.nx - 1) * dist.cell) / mc) + 1;
  const rows = Math.floor(((dist.nz - 1) * dist.cell) / mc) + 1;
  const pts = new Float32Array(rows * cols * 3);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = x0 + i * mc;
      const z = z0 + j * mc;
      const k = (j * cols + i) * 3;
      pts[k] = x; pts[k + 1] = style.land(x, z, dist.at(x, z), dist.inside(x, z)); pts[k + 2] = z;
    }
  }
  // A cell is meshed only when nothing of the course lies under it: not on ribbon coverage (the ribbons' own far ends
  // settle exactly on the land function and continue 4 m under the fill) and not near any channel footprint.
  const cover = model.cover;
  const omit = new Uint8Array((rows - 1) * (cols - 1));
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      let hit = false;
      if (style.fillRegion === 'inside') {
        const mx = x0 + (i + 0.5) * mc;
        const mz = z0 + (j + 0.5) * mc;
        if (dist.inside(mx, mz) < 0.5) { omit[j * (cols - 1) + i] = 1; continue; }
      }
      for (let sy = 0; sy <= 2 && !hit; sy++) {
        for (let sx = 0; sx <= 2; sx++) {
          const x = x0 + (i + sx / 2) * mc;
          const z = z0 + (j + sy / 2) * mc;
          if (dist.at(x, z) < 14 || cover.heightAt(x, z) > -999) { hit = true; break; }
        }
      }
      omit[j * (cols - 1) + i] = hit ? 1 : 0;
    }
  }
  // skylight shafts: the cell containing each axis is replaced by a ring patch with a round hole (below)
  const holes: Array<{ i: number; j: number; k: (typeof model.skylights)[number] }> = [];
  for (const k of model.skylights) {
    const i = Math.floor((k.x - x0) / mc);
    const j = Math.floor((k.z - z0) / mc);
    if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) continue;
    if (style.fillRegion === 'inside' && dist.inside(k.x, k.z) < 0.5) continue;
    omit[j * (cols - 1) + i] = 1;
    holes.push({ i, j, k });
  }
  const skip = (r: number, c: number): boolean => omit[r * (cols - 1) + c] === 1;
  // rows run toward +Z and columns toward +X: colDir x rowDir = (+X) x (+Z) = -Y, so flip to face up.
  // Solaris' infield island casts shadows onto the bay (it is near the course and shares the main terrain meshes);
  // Ironvale's plateau/mountain fill is far field: own bucket, outside every shadow cascade
  const casts = style.fillRegion === 'inside';
  const b = ctx.kit.terrain(style.backdrop.material, 0, 0, casts);
  const before = b.triangleCount;
  b.waterY = -1000;
  // Only the used cells are emitted (a skipQuad grid would still upload EVERY vertex of the 4 x 5 km region and inflate the
  // mesh bounds to the whole region, which drags the whole infield island through every shadow cascade).
  const nrm = (i: number, j: number): [number, number, number] => {
    const i0 = Math.max(0, i - 1); const i1 = Math.min(cols - 1, i + 1);
    const j0 = Math.max(0, j - 1); const j1 = Math.min(rows - 1, j + 1);
    const dx = pts[(j * cols + i1) * 3 + 1]! - pts[(j * cols + i0) * 3 + 1]!;
    const dz = pts[(j1 * cols + i) * 3 + 1]! - pts[(j0 * cols + i) * 3 + 1]!;
    const l = Math.hypot(dx / ((i1 - i0) * mc), 1, dz / ((j1 - j0) * mc));
    return [-(dx / ((i1 - i0) * mc)) / l, 1 / l, -(dz / ((j1 - j0) * mc)) / l];
  };
  const fp: number[] = [];
  const fn: number[] = [];
  const pushV = (i: number, j: number): void => {
    const o = (j * cols + i) * 3;
    fp.push(pts[o]!, pts[o + 1]!, pts[o + 2]!);
    const n = nrm(i, j);
    fn.push(n[0], n[1], n[2]);
  };
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      if (skip(r, c)) continue;
      // same diagonal and (flip = true) winding as GeoBuilder.grid: (a, c, b) and (b, c, d)
      pushV(c, r); pushV(c, r + 1); pushV(c + 1, r);
      pushV(c + 1, r); pushV(c, r + 1); pushV(c + 1, r + 1);
    }
  }
  if (fp.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(fn, 3));
    b.add(geo);
    geo.dispose();
  }
  const ground = model.ground;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      if (skip(r, c)) continue;
      const a = (r * cols + c) * 3;
      const bb = a + 3;
      const cc = ((r + 1) * cols + c) * 3;
      const dd = cc + 3;
      ground.addQuad(pts[a]!, pts[a + 1]!, pts[a + 2]!, pts[bb]!, pts[bb + 1]!, pts[bb + 2]!,
        pts[cc]!, pts[cc + 1]!, pts[cc + 2]!, pts[dd]!, pts[dd + 1]!, pts[dd + 2]!);
    }
  }
  for (const { i, j, k } of holes) addHoleRing(ctx, model, style, pts, cols, i, j, k, dist, casts);
  return b.triangleCount - before;
}

/**
 * Ring patch filling one omitted fill cell around a skylight: inner edge = the funnel mouth (a circle at the shaft top),
 * outer edge = the cell's square boundary with heights interpolated exactly like the neighbouring cells' edges, so the
 * seams close. Angles include the four cell corners.
 */
function addHoleRing(
  ctx: BuildContext, model: TerrainModel, style: TerrainStyle, pts: Float32Array, cols: number, ci: number, cj: number,
  k: { x: number; z: number; yTop: number; radius: number; mouth?: number }, dist: DistanceField, casts: boolean,
): void {
  void dist;
  const P = (i: number, j: number): [number, number, number] => {
    const o = (j * cols + i) * 3;
    return [pts[o]!, pts[o + 1]!, pts[o + 2]!];
  };
  const c00 = P(ci, cj); const c10 = P(ci + 1, cj); const c01 = P(ci, cj + 1); const c11 = P(ci + 1, cj + 1);
  const x0 = c00[0]; const x1 = c10[0]; const z0 = c00[2]; const z1 = c01[2];
  // height on the cell boundary at (x, z): bilinear of the corner heights (matches neighbouring cells along shared edges)
  const hb = (x: number, z: number): number => {
    const u = (x - x0) / (x1 - x0);
    const v = (z - z0) / (z1 - z0);
    return (c00[1] * (1 - u) + c10[1] * u) * (1 - v) + (c01[1] * (1 - u) + c11[1] * u) * v;
  };
  const cornerAngles = [c00, c10, c11, c01].map((c) => Math.atan2(c[2] - k.z, c[0] - k.x));
  const angles: number[] = [];
  const N = 56;
  for (let a = 0; a < N; a++) angles.push(-Math.PI + (a / N) * Math.PI * 2);
  for (const a of cornerAngles) angles.push(a);
  angles.sort((p, q) => p - q);
  const rTop = k.mouth ?? k.radius * 2.4;
  const rowsN = 5;
  const n = angles.length;
  const rp = new Float32Array(rowsN * (n + 1) * 3);
  for (let j = 0; j <= n; j++) {
    const th = angles[j % n]!;
    const dx = Math.cos(th);
    const dz = Math.sin(th);
    // distance along the ray from the axis to the square boundary
    let t = Infinity;
    if (dx > 1e-9) t = Math.min(t, (x1 - k.x) / dx); else if (dx < -1e-9) t = Math.min(t, (x0 - k.x) / dx);
    if (dz > 1e-9) t = Math.min(t, (z1 - k.z) / dz); else if (dz < -1e-9) t = Math.min(t, (z0 - k.z) / dz);
    const ox = k.x + dx * t;
    const oz = k.z + dz * t;
    const oy = hb(ox, oz);
    for (let r = 0; r < rowsN; r++) {
      const f = r / (rowsN - 1);
      const rr = rTop + (t - rTop) * f;
      const o = (r * (n + 1) + j) * 3;
      rp[o] = k.x + dx * rr;
      rp[o + 2] = k.z + dz * rr;
      rp[o + 1] = r === 0 ? k.yTop : r === rowsN - 1 ? oy : k.yTop + (oy - k.yTop) * Math.pow(f, 0.7);
    }
  }
  // rows run outward, columns around by increasing atan2: (tangent) x (outward) = up, so no flip
  const b = ctx.kit.terrain(style.backdrop.material, 0, 0, casts);
  b.waterY = -1000;
  b.grid(rowsN, n + 1, rp, { closeCols: true, flip: false });
  model.ground.addGrid(rowsN, n + 1, rp);
}

function buildIslands(ctx: BuildContext, model: TerrainModel, style: TerrainStyle, dist: DistanceField): FarFieldInfo {
  const spec = style.backdrop;
  const rng = ctx.rng('islands');
  const count = Math.round(spec.count * ctx.q.density ** 0.5);
  const cx = (dist.minX + dist.maxX) / 2;
  const cz = (dist.minZ + dist.maxZ) / 2;
  const reach = Math.max(dist.maxX - dist.minX, dist.maxZ - dist.minZ) / 2 + spec.far;
  const segs = Math.max(9, Math.round(14 * ctx.q.detail));
  const rings = Math.max(4, Math.round(6 * ctx.q.detail));
  const sea = style.seaLevel;
  let triangles = 0;
  let made = 0;
  for (let n = 0; n < count * 6 && made < count; n++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * reach;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    const radius = 38 + rng() * rng() * 220;
    const dd = dist.at(x, z);
    if (dd < spec.near + radius) continue;
    if (dd > spec.far + 600) continue;
    const peak = spec.minH + (spec.maxH - spec.minH) * Math.pow(rng(), 1.6) * clamp(radius / 160, 0.35, 1);
    const kind = rng() < 0.18 ? spec.accent : spec.material;
    const pts = new Float32Array((rings + 1) * (segs + 1) * 3);
    const seed = rng() * 1000;
    for (let j = 0; j <= rings; j++) {
      const rho = j / rings;
      for (let i = 0; i <= segs; i++) {
        const th = (i % segs) / segs * Math.PI * 2;
        const wob = 0.72 + 0.56 * fbm3(Math.cos(th) * 1.3 + seed, Math.sin(th) * 1.3, seed * 0.7, 3);
        const rr = radius * wob * rho;
        const px = x + Math.cos(th) * rr;
        const pz = z + Math.sin(th) * rr;
        const mass = Math.pow(Math.max(0, 1 - rho * rho), 0.75);
        const crag = 0.55 + 0.9 * ridged3(px * 0.025, seed, pz * 0.025, 3);
        let y: number;
        if (j === rings) y = sea - 30;
        else y = sea - 30 + (peak + 30) * smoothstep(0, 1, mass) * (j === 0 ? 1 : crag * 0.6 + 0.45);
        // stack the profile: steep cliffs near the waterline, scree skirt below
        const k = (j * (segs + 1) + i) * 3;
        pts[k] = px; pts[k + 1] = y; pts[k + 2] = pz;
      }
    }
    // rows run from the summit (j = 0) outward; (colDir = around, rowDir = outward) faces up when columns go
    // counter-clockwise seen from above, i.e. increasing theta with z = sin: flip depends on that handedness.
    // far field: its own bucket, outside the shadow cascades; flat shaded so the stacks read faceted like the sector
    // modules' own islands (the grid's smooth normals made pale domes)
    const b = ctx.kit.terrain(kind, 0, 0, false);
    b.waterY = sea;
    const before = b.triangleCount;
    const tris: number[] = [];
    const P = (j: number, i: number): [number, number, number] => {
      const o = (j * (segs + 1) + (i % segs)) * 3;
      return [pts[o]!, pts[o + 1]!, pts[o + 2]!];
    };
    const addTri = (a: number[], bb: number[], c: number[]): void => {
      const ux = bb[0]! - a[0]!; const uy = bb[1]! - a[1]!; const uz = bb[2]! - a[2]!;
      const vx = c[0]! - a[0]!; const vy = c[1]! - a[1]!; const vz = c[2]! - a[2]!;
      if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-3) return;
      tris.push(a[0]!, a[1]!, a[2]!, bb[0]!, bb[1]!, bb[2]!, c[0]!, c[1]!, c[2]!);
    };
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < segs; i++) {
        const A = P(j, i); const B = P(j, i + 1); const C = P(j + 1, i); const D = P(j + 1, i + 1);
        addTri(A, B, C);
        addTri(B, D, C);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
    geo.computeVertexNormals(); // non-indexed: one normal per face = flat shading
    b.add(geo);
    geo.dispose();
    model.ground.addGrid(rings + 1, segs + 1, pts);
    triangles += b.triangleCount - before;
    made++;
  }
  return { triangles, islands: made };
}
