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
import { clamp, smoothstep } from '../../../core/math';
import { fbm3, ridged3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import type { DistanceField } from './distField';
import type { TerrainModel } from './model';
import type { TerrainStyle } from './styleTypes';

export interface FarFieldInfo { triangles: number; islands: number }

export function buildFarField(ctx: BuildContext, model: TerrainModel, style: TerrainStyle, dist: DistanceField): FarFieldInfo {
  if (style.fill) return { triangles: buildLandFill(ctx, model, style, dist), islands: 0 };
  return buildIslands(ctx, model, style, dist);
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
  const skip = (r: number, c: number): boolean => omit[r * (cols - 1) + c] === 1;
  // rows run toward +Z and columns toward +X: colDir x rowDir = (+X) x (+Z) = -Y, so flip to face up.
  const b = ctx.kit.terrain(style.backdrop.material, 0, 0);
  const before = b.triangleCount;
  b.waterY = -1000;
  b.grid(rows, cols, pts, { flip: true, skipQuad: skip });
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
  return b.triangleCount - before;
}

function buildIslands(ctx: BuildContext, model: TerrainModel, style: TerrainStyle, dist: DistanceField): FarFieldInfo {
  const spec = style.backdrop;
  const rng = ctx.rng('islands');
  const count = Math.round(spec.count * ctx.q.density ** 0.5);
  const cx = (dist.minX + dist.maxX) / 2;
  const cz = (dist.minZ + dist.maxZ) / 2;
  const reach = Math.max(dist.maxX - dist.minX, dist.maxZ - dist.minZ) / 2 + spec.far;
  const segs = Math.max(12, Math.round(22 * ctx.q.detail));
  const rings = Math.max(4, Math.round(7 * ctx.q.detail));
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
    const b = ctx.kit.terrain(kind, 0, 0);
    b.waterY = sea;
    const before = b.triangleCount;
    b.grid(rings + 1, segs + 1, pts, { closeCols: true, flip: false });
    model.ground.addGrid(rings + 1, segs + 1, pts);
    triangles += b.triangleCount - before;
    made++;
  }
  return { triangles, islands: made };
}
