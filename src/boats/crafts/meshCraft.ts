/**
 * Craft whose shape comes from a mesh modelled outside the code (Blender), drawn by the same materials, liveries and
 * Overdrive rig as the hand-written craft. Two kinds:
 *   meshCraft(base, obj)   a new shape for an existing boat: the original supplies the rig, anchors, plumes and gauge.
 *   rigCraft(rig, pieces)  a boat made entirely in Blender: the rig, nozzles and anchors come with the model.
 *
 * Piece names say how each one is drawn:  <group>__<CODE>__<part>[__<idle>_<peak>]
 *   group  paint | trim | glass | emissive
 *   CODE   a PaintCode / TrimCode / EmissiveCode name (glass: NONE)
 *   part   root, or a rig part (finR, intakeL, ...)
 *   idle_peak  emissive RAMP brightness at rest and in Overdrive (default 0.2_2.2)
 * Blender adds suffixes such as ".001" to duplicate names; they are ignored.
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode, type MatGroup } from '../kit/codes';
import { ledBar } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { ROOT, type Ease, type PartId } from '../kit/rig';
import type { V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';

export interface MeshPiece {
  name: string;
  position: ArrayLike<number>;
  normal: ArrayLike<number>;
  index?: ArrayLike<number>;
}

/** Rig, nozzles and anchors of a Blender-made boat, in the GAME frame (bow -Z, +X starboard, +Y up, metres). */
export interface MeshRig {
  /** Parents before children. `angle` in radians, `slide` in metres, both reached at full Overdrive. */
  parts: ReadonlyArray<{
    name: string; parent?: string; pivot?: V3; axis?: V3; angle?: number; slide?: V3; scale?: V3;
    window?: readonly [number, number]; ease?: Ease;
  }>;
  /** Exhaust flames: where each starts, its part, throat radius and flame length. */
  nozzles: ReadonlyArray<{ pos: V3; part?: string; radius: number; length: number }>;
  /** The 12-segment boost light bar on the transom. */
  ledBar?: { at: V3; width: number; height?: number };
  stern: V3;
  chineL: V3;
  chineR: V3;
  cockpit: V3;
}

/** Minimal OBJ reader: positions and normals per named object, triangulated as fans. */
export function parseObj(text: string): MeshPiece[] {
  const v: number[] = [];
  const vn: number[] = [];
  const pieces: { name: string; position: number[]; normal: number[] }[] = [];
  let cur: (typeof pieces)[number] | null = null;
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f[0] === 'v') v.push(Number(f[1]), Number(f[2]), Number(f[3]));
    else if (f[0] === 'vn') vn.push(Number(f[1]), Number(f[2]), Number(f[3]));
    else if (f[0] === 'o' || f[0] === 'g') {
      cur = { name: f[1] ?? '', position: [], normal: [] };
      pieces.push(cur);
    } else if (f[0] === 'f' && cur) {
      const corners = f.slice(1).map((c) => {
        const [vi, , ni] = c.split('/');
        const at = (i: string | undefined, count: number): number => {
          const n = Number(i);
          return n < 0 ? count + n : n - 1;
        };
        return { p: at(vi, v.length / 3), n: ni ? at(ni, vn.length / 3) : -1 };
      });
      for (let i = 1; i + 1 < corners.length; i++) {
        for (const c of [corners[0]!, corners[i]!, corners[i + 1]!]) {
          cur.position.push(v[c.p * 3]!, v[c.p * 3 + 1]!, v[c.p * 3 + 2]!);
          if (c.n >= 0) cur.normal.push(vn[c.n * 3]!, vn[c.n * 3 + 1]!, vn[c.n * 3 + 2]!);
        }
      }
    }
  }
  return pieces.filter((p) => p.position.length > 0);
}

const CODES: Record<string, Readonly<Record<string, number>>> = {
  paint: PaintCode, trim: TrimCode, emissive: EmissiveCode, glass: { NONE: 0 },
};

function partId(c: CraftBuilder, name: string): PartId {
  if (name === 'root') return ROOT;
  const id = c.rig.parts.findIndex((p) => p.name === name);
  if (id < 0) throw new Error(`mesh craft: the rig has no part "${name}"`);
  return id;
}

function addPieces(c: CraftBuilder, pieces: readonly MeshPiece[]): void {
  for (const piece of pieces) {
    const [group, codeName, partName, glow] = piece.name.replace(/\.\d{3}$/, '').split('__') as [string, string, string, string?];
    const code = CODES[group]?.[codeName];
    if (code === undefined) throw new Error(`mesh piece "${piece.name}": unknown group or code`);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(piece.position, 3));
    if (piece.index) g.setIndex(Array.from(piece.index));
    if (piece.normal.length === piece.position.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(piece.normal, 3));
    else g.computeVertexNormals();
    let aux: [number, number] | undefined;
    if (group === 'emissive' && code === EmissiveCode.RAMP) {
      const m = /^(\d*\.?\d+)_(\d*\.?\d+)$/.exec(glow ?? '');
      aux = m ? [Number(m[1]), Number(m[2])] : [0.2, 2.2];
    }
    c.add(group as MatGroup, g, { part: partId(c, partName), code, aux });
  }
}

export function meshCraft(base: CraftDef, objText: string): CraftDef {
  const pieces = parseObj(objText);
  return {
    build(c: CraftBuilder): void {
      // run the original for its rig, anchors, plumes and LED gauge; drop the rest of its geometry
      const add = c.add.bind(c);
      c.add = (group, g, o = {}) => {
        if (group === 'plume' || group === 'haze' || (group === 'emissive' && o.code === EmissiveCode.LED)) add(group, g, o);
        else g.dispose();
      };
      base.build(c);
      c.add = add;
      addPieces(c, pieces);
    },
  };
}

/**
 * Model triangles allowed per level of detail. A craft may draw 18,000 (rival) or 70,000 (hero) with its plumes and
 * light bar, and a Blender model comes in one level only, so one that is over is thinned here.
 */
export const MESH_TRIANGLES = { rival: 16000, hero: 66000 } as const;

const triangleCount = (p: MeshPiece): number => (p.index ? p.index.length : p.position.length / 3) / 3;

/**
 * Vertex clustering on a grid of `cell` metres. Every corner in a cell moves to the cell's mean, so surfaces stay
 * closed; normals are averaged per facing direction, so hard edges stay hard.
 */
function cluster(piece: MeshPiece, cell: number): MeshPiece {
  const { position: p, normal: n, index: ix } = piece;
  const count = p.length / 3;
  const cells = new Map<string, number>();
  const cellOf: number[] = [];
  const mean: { x: number; y: number; z: number; k: number }[] = [];
  for (let v = 0; v < count; v++) {
    const x = p[v * 3]!, y = p[v * 3 + 1]!, z = p[v * 3 + 2]!;
    const key = `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    let id = cells.get(key);
    if (id === undefined) {
      id = mean.length;
      cells.set(key, id);
      mean.push({ x: 0, y: 0, z: 0, k: 0 });
    }
    const m = mean[id]!;
    m.x += x; m.y += y; m.z += z; m.k++;
    cellOf.push(id);
  }
  const corners = new Map<number, number>();
  const vert: number[] = [];
  const position: number[] = [];
  const sum: THREE.Vector3[] = [];
  for (let v = 0; v < count; v++) {
    const nx = n[v * 3]!, ny = n[v * 3 + 1]!, nz = n[v * 3 + 2]!;
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const facing = ax >= ay && ax >= az ? (nx > 0 ? 0 : 1) : ay >= az ? (ny > 0 ? 2 : 3) : (nz > 0 ? 4 : 5);
    const key = cellOf[v]! * 6 + facing;
    let at = corners.get(key);
    if (at === undefined) {
      at = sum.length;
      corners.set(key, at);
      const m = mean[cellOf[v]!]!;
      position.push(m.x / m.k, m.y / m.k, m.z / m.k);
      sum.push(new THREE.Vector3());
    }
    sum[at]!.x += nx; sum[at]!.y += ny; sum[at]!.z += nz;
    vert.push(at);
  }
  const index: number[] = [];
  const total = ix ? ix.length : count;
  for (let i = 0; i < total; i += 3) {
    const a = ix ? ix[i]! : i, b = ix ? ix[i + 1]! : i + 1, c = ix ? ix[i + 2]! : i + 2;
    if (cellOf[a] === cellOf[b] || cellOf[b] === cellOf[c] || cellOf[a] === cellOf[c]) continue;
    index.push(vert[a]!, vert[b]!, vert[c]!);
  }
  return { name: piece.name, position, normal: sum.flatMap((s) => s.normalize().toArray()), index };
}

/** Pieces that are drawn the same way (Blender numbers the copies) as one, so that many small ones can be thinned. */
function joinAlike(pieces: readonly MeshPiece[]): MeshPiece[] {
  const joined = new Map<string, { name: string; position: number[]; normal: number[]; index: number[] }>();
  for (const p of pieces) {
    const name = p.name.replace(/\.\d{3}$/, '');
    let into = joined.get(name);
    if (!into) joined.set(name, (into = { name, position: [], normal: [], index: [] }));
    const base = into.position.length / 3;
    for (let i = 0; i < p.position.length; i++) {
      into.position.push(p.position[i]!);
      into.normal.push(p.normal[i]!);
    }
    const corners = p.index ? p.index.length : p.position.length / 3;
    for (let i = 0; i < corners; i++) into.index.push(base + (p.index ? p.index[i]! : i));
  }
  return [...joined.values()];
}

/**
 * The pieces as given when they fit in `max` triangles, otherwise joined and clustered on a coarser and coarser grid
 * until they do. Pieces without normals are left alone.
 */
export function thinPieces(pieces: readonly MeshPiece[], max: number): readonly MeshPiece[] {
  const total = (list: readonly MeshPiece[]): number => list.reduce((sum, p) => sum + triangleCount(p), 0);
  if (total(pieces) <= max || pieces.some((p) => p.normal.length !== p.position.length)) return pieces;
  const joined = joinAlike(pieces);
  let out: readonly MeshPiece[] = joined;
  for (let cell = 0.02; total(out) > max && cell < 1; cell *= 1.2) {
    out = joined.map((p) => (triangleCount(p) > 60 ? cluster(p, cell) : p)).filter((p) => triangleCount(p) > 0);
  }
  return out;
}

export function rigCraft(rig: MeshRig, pieces: readonly MeshPiece[]): CraftDef {
  const levels: Partial<Record<'hero' | 'rival', readonly MeshPiece[]>> = {};
  return {
    build(c: CraftBuilder): void {
      for (const p of rig.parts) {
        const { parent, ...rest } = p;
        c.part({ ...rest, parent: parent ? partId(c, parent) : ROOT });
      }
      addPieces(c, (levels[c.detail] ??= thinPieces(pieces, MESH_TRIANGLES[c.detail])));
      if (rig.ledBar) ledBar(c, rig.ledBar);
      for (const n of rig.nozzles) {
        c.nozzle({ pos: n.pos, part: partId(c, n.part ?? 'root'), radius: n.radius, length: n.length });
      }
      c.sternAnchor(rig.stern);
      c.chines(rig.chineL, rig.chineR);
      c.cockpit(rig.cockpit);
    },
  };
}
