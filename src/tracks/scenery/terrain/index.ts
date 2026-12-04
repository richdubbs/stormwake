/**
 * Generic channel terrain pass: `buildChannelTerrain(ctx)`.
 *
 * For EVERY branch of the layout it builds, with `ctx.kit.terrain(kind, x, z)` builders (so everything merges
 * into a few draw calls per material and 400 m chunk):
 *   1. the seabed (floor) of the channel, sitting `depth` below the local water, dished toward the edges;
 *   2. side walls per side from the style: 'rise' cliffs/retaining walls, 'drop' aqueduct faces, 'shelf' beaches
 *      and open-sea shelves, all starting exactly at the channel edge;
 *   3. tunnel shells (floor + walls + vault/pipe/cave) for every layout.tunnels entry, with portal headwalls;
 *   4. far field: skirts on every ribbon plus a backdrop (islands for Solaris, a mountain ring for Ironvale).
 * It also fills `ctx.ground` (a height query over the same triangles) and `ctx.terrain` (tunnel shells, skylights).
 * Deterministic: only the layout, the style and the noise functions feed it.
 */
import type { BuildContext } from '../kit/types';
import { buildChannels } from './channel';
import { DistanceField } from './distField';
import { Emitter } from './emit';
import type { DebugPatch } from './emit';
import { buildFarField } from './farField';
import { buildTunnels } from './tunnels';
import { ironvaleStyle } from './ironvaleStyle';
import { TerrainModel } from './model';
import { solarisStyle } from './solarisStyle';
import { synesthesiaTerrainStyle } from '../synesthesia/terrainStyle';
import { calderaTerrainStyle } from '../caldera/terrainStyle';
import { frostmawTerrainStyle } from '../frostmaw/terrainStyle';
import { kowloonTerrainStyle } from '../kowloon/terrainStyle';
import { buildStations } from './stations';
import { createTrackSample, type PlayableTrackId } from '../../../core/types';
import type { BranchStations } from './stations';
import type { TerrainStyle } from './styleTypes';

export type { TerrainApi, TunnelShellInfo, Skylight } from './api';
export { TerrainModel } from './model';
export { GroundIndex } from './GroundIndex';

export interface TerrainBuildInfo {
  /** Footprint index (tests / debugging). */
  faces?: import('./carve').FaceIndex;
  triangles: number;
  patches: number;
  stations: number;
  /** Build time of each phase (ms): stations, channels, tunnels, farField. */
  ms: { stations: number; channels: number; tunnels: number; far: number; channelPhases: { profile: number; faceIndex: number; carve: number; emit: number; total: number }; build: number; index: number };
}

export function styleFor(id: BuildContext['id']): TerrainStyle {
  // Looked up at call time: the styles sit in modules that import each other's helpers.
  const styles: Readonly<Record<PlayableTrackId, TerrainStyle>> = {
    solaris: solarisStyle, ironvale: ironvaleStyle, synesthesia: synesthesiaTerrainStyle,
    frostmaw: frostmawTerrainStyle, kowloon: kowloonTerrainStyle, caldera: calderaTerrainStyle,
  };
  return styles[id];
}

/**
 * Station breaks on the built side of every end of the stretches a style omits on a branch (`BranchDef.sealOmitted`). Two per
 * end, so that one survives `buildStations` merging stations less than 0.75 m apart.
 */
function omissionEdges(style: TerrainStyle, branch: number, length: number): number[] {
  if (!style.omitRow) return [];
  const out: number[] = [];
  const omitted = (s: number): boolean => style.omitRow!(branch, s);
  for (let a = 0; a + 0.5 <= length; a += 0.5) {
    const first = omitted(a);
    if (omitted(a + 0.5) === first) continue;
    let lo = a;
    let hi = a + 0.5;
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      if (omitted(m) === first) lo = m; else hi = m;
    }
    const edge = first ? hi : lo;
    const into = first ? 1 : -1;
    out.push(edge + into * 0.01, edge + into * 0.77);
  }
  return out;
}

export function buildChannelTerrain(
  ctx: BuildContext, styleOverride?: TerrainStyle, debug?: DebugPatch[],
): TerrainBuildInfo {
  const model = ctx.terrain;
  if (!(model instanceof TerrainModel)) throw new Error('buildChannelTerrain: ctx was not made by createBuildContext');
  const style = styleOverride ?? styleFor(ctx.id);
  model.seaLevel = style.seaLevel;
  const materials = style.materials?.();
  if (materials) {
    ctx.kit.setTerrainMaterials(materials);
    ctx.addDynamic({ update() { /* static */ }, dispose() { for (const m of Object.values(materials)) m.dispose(); } });
  }
  const q = ctx.q;
  // sector:budget: medium / low tessellate coarser than before (9.5 / 6 / 9 and 13 / 5 / 7: now 14 / 4 / 6 and 16 / 4 / 5) for the 350k triangle budget on medium
  const step = q.quality === 'ultra' ? 6 : q.quality === 'high' ? 7.5 : q.quality === 'medium' ? 14 : 16;
  // a course may tessellate its cross-section its own way (Kowloon hides its walls behind a city and its bed under black water)
  const cross = style.crossSection?.(q.quality);
  const Ns = cross?.Ns ?? (q.quality === 'ultra' ? 9 : q.quality === 'high' ? 8 : q.quality === 'medium' ? 4 : 4);
  const Nf = cross?.Nf ?? (q.quality === 'ultra' ? 13 : q.quality === 'high' ? 11 : q.quality === 'medium' ? 6 : 5);

  const t0 = performance.now();
  style.prepare?.(ctx.layout, ctx.spline);
  const skips = style.skips(ctx.layout, ctx.spline);
  const stations: BranchStations[] = [];
  for (let b = 0; b < ctx.spline.branchCount; b++) {
    const breaks: number[] = [];
    for (const sk of skips) if (sk.branch === b) breaks.push(sk.s0, sk.s1);
    if (style.stationBreaks) breaks.push(...style.stationBreaks(b));
    if (ctx.layout.branches[b]?.sealOmitted) breaks.push(...omissionEdges(style, b, ctx.spline.length(b)));
    stations.push(buildStations(ctx.spline, ctx.layout, b, step, breaks));
  }
  // skylight axes (cave roof holes): known before any geometry so ribbons above can leave the shaft tops open
  const sample = createTrackSample();
  for (const sk of style.skylights(ctx.layout, ctx.spline)) {
    const def = ctx.layout.tunnels[sk.tunnel];
    if (!def || def.branch >= ctx.spline.branchCount) continue;
    ctx.spline.sampleAt(def.branch, sk.s, 0, sample);
    const off = sk.u * sample.halfWidth;
    model.skylights.push({
      x: sample.cx + sample.rx * off, z: sample.cz + sample.rz * off, yRoof: sample.y + def.height, yTop: sample.y + def.height + sk.rise,
      radius: sk.radius, tunnel: sk.tunnel,
    });
  }
  const t1 = performance.now();
  if (style.depthAt) {
    for (const bs of stations) for (const r of bs.rows) r.depth = style.depthAt(ctx.layout, bs.branch, r.s, bs.length, r.depth);
  }
  const tunnelStyles = ctx.layout.tunnels.map((t, i) => style.tunnel(t, i));
  // a course may paint its terrain with a material of its own (Kowloon: the city atlas instead of plain concrete)
  ctx.kit.setTerrainSkin(style.surfaceMaterial ? (kind) => style.surfaceMaterial!(ctx, kind) : null);
  const emitter = new Emitter(ctx.kit, model.ground, model.cover);
  if (debug) emitter.debug = debug;
  const dist = new DistanceField(stations, style.fill ? 1800 : 500, 48, style.fillRegion === 'inside');
  const channels = buildChannels(ctx, style, stations, dist, emitter, { Ns, Nf, relief: q.quality === 'ultra' || q.quality === 'high' }, skips, tunnelStyles, model.skylights);
  const t2 = performance.now();
  buildTunnels(ctx, model, style, stations, emitter, channels.floors, (x, z) => style.land(x, z, dist.at(x, z), dist.inside(x, z)), channels.faces);
  const t3 = performance.now();
  const far = buildFarField(ctx, model, style, dist);
  ctx.kit.setTerrainSkin(null);
  const t4 = performance.now();
  return {
    faces: channels.faces,
    triangles: emitter.triangles + far.triangles,
    patches: emitter.patches,
    stations: stations.reduce((a, b) => a + b.rows.length, 0),
    ms: { stations: t1 - t0, channels: t2 - t1, tunnels: t3 - t2, far: t4 - t3, channelPhases: channels.ms, build: emitter.msBuild, index: emitter.msIndex },
  };
}
