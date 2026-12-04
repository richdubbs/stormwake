/**
 * Grotto Vault: kit routing and mesh merging.
 *
 * The whole module routes its static geometry through ONE kit anchor (the middle of the cave), so every material costs
 * exactly one draw call for the entire grotto (mouth, cave, shrine, chute) instead of one per 400 m chunk.
 * `bake` merges fx meshes (beams, flames, spray cones, waterfall sheets) that share a material into one mesh
 * with their world transforms baked into the vertices.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { marbleAt } from './colonnadeMarble';

export interface GrottoKit {
  /** Anchor point (selects the kit chunk). */
  readonly ax: number;
  readonly az: number;
  /** Triplanar rock: limestone / mossRock. waterY: local water height for the wet band (-1000 = dry). */
  lime(waterY?: number): GeoBuilder;
  moss(waterY?: number): GeoBuilder;
  /** PBR prop material. */
  surface(kind: Parameters<BuildContext['kit']['surface']>[0], castShadow?: boolean): GeoBuilder;
  leaf(): GeoBuilder;
  bark(): GeoBuilder;
  emissive(color: string, intensity: number): GeoBuilder;
}

export function createGrottoKit(ctx: BuildContext, ax: number, az: number): GrottoKit {
  return {
    ax, az,
    lime(wy = -1000) { const b = ctx.kit.terrain('limestone', ax, az); b.waterY = wy; return b; },
    moss(wy = -1000) { const b = ctx.kit.terrain('mossRock', ax, az); b.waterY = wy; return b; },
    surface(kind, castShadow = true) { return kind === 'marble' ? marbleAt(ctx, ax, az, castShadow) : ctx.kit.surface(kind, ax, az, castShadow); },
    leaf() { return ctx.kit.surface('foliage', ax, az, false); },
    bark() { return ctx.kit.surface('timber', ax, az, false); },
    emissive(color, intensity) { return ctx.kit.emissive(color, intensity, ax, az); },
  };
}

const _m = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();

/**
 * Merge meshes (position, optional normal / uv / `aWf` waterfall attribute) with their world matrices baked in. `aWf`
 * (x = metres across the sheet) is offset by `i * 7.31` per mesh so streaks of neighbouring sheets do not run in lockstep.
 * The sources keep their own (fx-cached) geometry: nothing here disposes it.
 */
export function bake(meshes: readonly THREE.Mesh[]): THREE.BufferGeometry | null {
  if (meshes.length === 0) return null;
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const wf: number[] = [];
  const idx: number[] = [];
  let hasN = false;
  let hasWf = false;
  meshes.forEach((mesh, mi) => {
    mesh.updateMatrixWorld(true);
    _m.copy(mesh.matrixWorld);
    _nm.getNormalMatrix(_m);
    const g = mesh.geometry;
    const gp = g.getAttribute('position');
    const gn = g.getAttribute('normal');
    const gu = g.getAttribute('uv');
    const gw = g.getAttribute('aWf');
    const gi = g.getIndex();
    hasN = hasN || !!gn;
    hasWf = hasWf || !!gw;
    const base = pos.length / 3;
    for (let i = 0; i < gp.count; i++) {
      _v.set(gp.getX(i), gp.getY(i), gp.getZ(i)).applyMatrix4(_m);
      pos.push(_v.x, _v.y, _v.z);
      if (gn) { _n.set(gn.getX(i), gn.getY(i), gn.getZ(i)).applyMatrix3(_nm).normalize(); nor.push(_n.x, _n.y, _n.z); }
      uvs.push(gu ? gu.getX(i) : 0, gu ? gu.getY(i) : 0);
      if (gw) wf.push(gw.getX(i) + mi * 7.31, gw.getY(i), gw.getZ(i), gw.getW(i));
    }
    if (gi) for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i));
    else for (let i = 0; i < gp.count; i++) idx.push(base + i);
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (hasN) out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (hasWf) out.setAttribute('aWf', new THREE.Float32BufferAttribute(wf, 4));
  out.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
