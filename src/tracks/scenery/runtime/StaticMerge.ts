/**
 * Static mesh merge (budget pass): merges meshes that are PROVEN static and share one material (or one fx palette variant) into
 * a few world-space meshes per sector window, and splits lap-wide meshes along the course, so a view pays one draw per
 * (material, chunk) instead of one per original mesh.
 *
 * Staticness is proven, not assumed: after the build the runtime's DynamicParts are driven through a sweep (3 modes x world
 * null / phase 0 / 1 / 2 / everything spent x several camera positions and times) and only meshes whose world matrix, whole
 * ancestor visibility chain, geometry buffers (versions, draw range), material, render order, shadow flags and layers NEVER
 * changed are merged. Gameplay objects (gates, rings, pickups, hazards, obstacles, destructibles, curtains, boosters, the
 * catastrophe barge...) are never touched: some of their state is driven by bus events a sweep cannot trigger.
 *
 * What merges, exactly:
 *  - fx library meshes (waterfall, beam, flame, mist, rainbow arcs): the material's palette variant (FxLibrary.mergeInfo) reads
 *    its parameters and its object-space inputs per vertex, so ALL meshes of a family merge whatever their tint / flow /
 *    intensity and wherever they stand; the pixels are the same (the shader is identical, only its inputs move to attributes).
 *  - cloth batches and any other material: only meshes whose world matrix is the identity (their vertices already are in world
 *    space, so baking changes nothing).
 * Merged meshes are owned by the runtime (children of the runtime group, geometry disposed with it); the originals are detached
 * from the scene and their own geometry / material bookkeeping stays with their modules (shared materials are never touched).
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../core/contracts';
import type { EventMode } from '../../../core/types';
import type { FxMergeInfo } from '../kit/fx';
import { chaseCamera } from './budget';
import { cosmeticDrops } from './budgetConfig';
import { apparentSize, classifyObject, namePath, objectCull } from './classify';
import type { BudgetConfig } from './budgetConfig';
import type { RuntimeParts } from './context';
import { meanView, viewSamples, type Item } from './viewModel';

export interface MergeStats {
  /** Meshes that passed the static filters, were proven static by the sweep, and groups / meshes produced. */
  candidates: number;
  proven: number;
  merged: number;
  groups: number;
  meshesOut: number;
  /** Reasons a mesh was left alone (name -> count). */
  rejected: Record<string, number>;
  /** Groups left alone because no chunking drew clearly less than the originals. */
  skipped: number;
  /** Estimated mean draws per chase view of the merged groups: before / after. */
  drawsBefore: number;
  drawsAfter: number;
  /** First few mesh names per rejection reason (diagnostics). */
  rejectedNames: Record<string, string[]>;
  sweepMs: number;
  mergeMs: number;
  sweepError?: string;
}

const SIG = 24;
/** Parts whose state also follows bus events (a sweep cannot trigger those): never merged. */
const EVENT_DRIVEN = /^(checkpoint|gate|gantry|rings|pickups)/;

interface Candidate {
  mesh: THREE.Mesh;
  info: FxMergeInfo | null;
}

const isIdentity = (e: ArrayLike<number>): boolean => {
  for (let i = 0; i < 16; i++) if (Math.abs(e[i]! - ((i % 5) === 0 ? 1 : 0)) > 1e-9) return false;
  return true;
};

function chainVisible(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    if (!p.visible) return false;
    if (p === root) return true;
  }
  return true;
}

// ───────────────────────────── the sweep ─────────────────────────────

function makeWorld(parts: RuntimeParts, kind: 'p0' | 'p1' | 'p2' | 'spent', time: number): WorldState {
  const layout = parts.ctx.layout;
  const w: WorldState = {
    time,
    mode: 'arcade',
    leaderLap: kind === 'p2' ? 2 : 1,
    leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length).fill(kind === 'spent' ? time + 30 : 0),
    destroyed: new Uint8Array(layout.destructibles.length).fill(kind === 'spent' ? 1 : 0),
    hazardReadyAt: new Float64Array(layout.hazards.length).fill(kind === 'spent' ? time + 3600 : 0),
    gateOpen: new Float32Array(layout.gates.length).fill(kind === 'spent' ? 0 : 1),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0 as 0 | 1 | 2, triggeredAt: -1, impactAt: -1 })),
  };
  for (let i = 0; i < w.catastrophes.length; i++) {
    const c = w.catastrophes[i]!;
    const delay = layout.catastrophes[i]!.impactDelay;
    if (kind === 'p1') { c.phase = 1; c.triggeredAt = Math.max(0, time - delay * 0.5); c.impactAt = c.triggeredAt + delay; }
    else if (kind === 'p2') { c.phase = 2; c.impactAt = Math.max(0, time - 40); c.triggeredAt = Math.max(0, c.impactAt - delay); }
  }
  return w;
}

/** Fill `out` (SIG numbers) with the state of `m` that merging must not lose. */
function signature(m: THREE.Mesh, root: THREE.Object3D, ids: Map<object, number>, out: Float64Array, o: number): void {
  const e = m.matrixWorld.elements;
  for (let i = 0; i < 16; i++) out[o + i] = e[i]!;
  out[o + 16] = chainVisible(m, root) ? 1 : 0;
  out[o + 17] = m.renderOrder;
  out[o + 18] = (m.castShadow ? 1 : 0) + (m.receiveShadow ? 2 : 0);
  out[o + 19] = m.layers.mask;
  const g = m.geometry;
  out[o + 20] = g.drawRange.start;
  out[o + 21] = Number.isFinite(g.drawRange.count) ? g.drawRange.count : -1;
  let ver = g.index ? g.index.version : 0;
  const attrs = g.attributes;
  for (const k in attrs) ver += (attrs[k] as unknown as { version?: number }).version ?? 0;
  out[o + 22] = ver;
  const mat = m.material as THREE.Material;
  let id = ids.get(mat);
  if (id === undefined) { id = ids.size + 1; ids.set(mat, id); }
  let gid = ids.get(g);
  if (gid === undefined) { gid = ids.size + 1; ids.set(g, gid); }
  out[o + 23] = id * 1e6 + gid;
}

/**
 * Drive the runtime's parts through the sweep and return, per candidate, whether it never changed. Leaves the runtime in the
 * menu-backdrop state (arcade, no world). Throws are caught by the caller (nothing is then merged).
 */
function proveStatic(parts: RuntimeParts, cands: THREE.Mesh[]): Uint8Array {
  const root = parts.root;
  const ids = new Map<object, number>();
  const n = cands.length;
  const base = new Float64Array(n * SIG);
  const cur = new Float64Array(n * SIG);
  root.updateMatrixWorld(true);
  for (let i = 0; i < n; i++) signature(cands[i]!, root, ids, base, i * SIG);
  const stable = new Uint8Array(n).fill(1);
  for (let i = 0; i < n; i++) if (base[i * SIG + 16] === 0) stable[i] = 0; // hidden from the start: not a merge candidate
  const spline = parts.ctx.spline;
  const L = spline.mainLength;
  const cams = [0.08, 0.31, 0.57, 0.84].map((f) => chaseCamera(spline, f * L));
  const kinds: Array<'p0' | 'p1' | 'p2' | 'spent' | null> = [null, 'p0', 'p1', 'p2', 'spent'];
  const modes: EventMode[] = ['arcade', 'slalom', 'gauntlet'];
  let k = 0;
  for (const mode of modes) {
    for (const part of parts.dynamics) part.setMode?.(mode);
    for (const kind of kinds) {
      for (const cam of cams) {
        const time = 3.7 + k * 17.3;
        k++;
        const world = kind ? makeWorld(parts, kind, time) : null;
        if (world) world.mode = mode;
        for (let rep = 0; rep < 2; rep++) {
          for (const part of parts.dynamics) part.update(1 / 30, time + rep / 30, cam, world);
        }
        root.updateMatrixWorld(true);
        for (let i = 0; i < n; i++) {
          if (stable[i] === 0) continue;
          signature(cands[i]!, root, ids, cur, i * SIG);
          for (let j = 0; j < SIG; j++) if (cur[i * SIG + j] !== base[i * SIG + j]) { stable[i] = 0; break; }
        }
      }
    }
  }
  // back to the menu-backdrop state the runtime starts in
  for (const part of parts.dynamics) part.setMode?.('arcade');
  const cam0 = cams[0]!;
  for (let rep = 0; rep < 3; rep++) for (const part of parts.dynamics) part.update(1 / 30, rep / 30, cam0, null);
  return stable;
}

// ───────────────────────────── candidate selection ─────────────────────────────

function collect(cfg: BudgetConfig, parts: RuntimeParts, skip: Set<THREE.Object3D>, rejected: Record<string, number>, names: Record<string, string[]>): Candidate[] {
  const out: Candidate[] = [];
  const drops = cosmeticDrops(parts.ctx.quality);
  let current = '';
  const reject = (why: string): void => {
    rejected[why] = (rejected[why] ?? 0) + 1;
    const l = names[why] ?? (names[why] = []);
    if (l.length < 40) l.push(current);
  };
  parts.root.updateMatrixWorld(true);
  parts.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || skip.has(o)) return;
    current = namePath(o) || o.name || '(unnamed)';
    const im = m as unknown as { isInstancedMesh?: boolean; isSkinnedMesh?: boolean; isBatchedMesh?: boolean };
    if (im.isInstancedMesh || im.isSkinnedMesh || im.isBatchedMesh) return reject('instanced/skinned');
    if (o.userData.budgetIgnore || o.userData.noMerge) return reject('flagged');
    if (Array.isArray(m.material)) return reject('multi-material');
    const g = m.geometry;
    const pos = g.getAttribute('position');
    if (!pos || pos.count === 0) return reject('empty');
    if (!m.frustumCulled) return reject('not frustum culled');
    if (g.morphAttributes && Object.keys(g.morphAttributes).length > 0) return reject('morph');
    if (g.getAttribute('tangent')) return reject('tangent');
    if (g.drawRange.start !== 0 || Number.isFinite(g.drawRange.count)) return reject('draw range');
    if (Object.prototype.hasOwnProperty.call(m, 'onBeforeRender') || Object.prototype.hasOwnProperty.call(m, 'onAfterRender')) return reject('render hooks');
    if (drops.some((re) => re.test(o.name))) return reject('cosmetic drop');
    const mat = m.material as THREE.Material;
    if (EVENT_DRIVEN.test(namePath(o))) return reject('event-driven');
    if (mat.userData.noMerge) return reject('material');
    const info = parts.fx.mergeInfo?.(mat) ?? null;
    if (cfg.mergeKinds && !cfg.mergeKinds.includes(info ? info.kind : 'custom')) return reject('kind disabled');
    const ident = isIdentity(m.matrixWorld.elements);
    if (info ? info.identityOnly && !ident : !ident) return reject('transform');
    if (info === null && (mat as unknown as { isShaderMaterial?: boolean }).isShaderMaterial) return reject('material');
    out.push({ mesh: m, info });
  });
  return out;
}

// ───────────────────────────── baking, partition, emission ─────────────────────────────

interface AttrData {
  name: string;
  itemSize: number;
  ctor: new (n: number) => ArrayLike<number> & { [i: number]: number };
  normalized: boolean;
  data: ArrayLike<number> & { [i: number]: number };
}

interface Group {
  key: string;
  material: THREE.Material;
  members: Candidate[];
}

const isInterleaved = (a: unknown): boolean => (a as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute === true;

const layoutSig = (g: THREE.BufferGeometry): string =>
  Object.keys(g.attributes).sort().map((k) => {
    const a = g.attributes[k]!;
    return `${k}:${a.itemSize}:${(a.array as { constructor: { name: string } }).constructor.name}:${a.normalized ? 1 : 0}`;
  }).join(',') + `|${g.index ? 'i' : 'n'}`;

function bakeGroup(
  grp: Group, mergeLocal: boolean, mergeOrigin: boolean,
): { attrs: Map<string, AttrData>; index: Uint32Array; vertexCount: number; vMember: Uint16Array; pad: Float32Array } {
  let nv = 0;
  let ni = 0;
  for (const c of grp.members) {
    const g = c.mesh.geometry;
    nv += g.getAttribute('position').count;
    ni += g.index ? g.index.count : g.getAttribute('position').count;
  }
  const first = grp.members[0]!.mesh.geometry;
  const attrs = new Map<string, AttrData>();
  for (const name of Object.keys(first.attributes).sort()) {
    const a = first.attributes[name]!;
    const ctor = isInterleaved(a) ? Float32Array : (a.array.constructor as AttrData['ctor']);
    attrs.set(name, { name, itemSize: a.itemSize, ctor, normalized: a.normalized, data: new (ctor as unknown as new (n: number) => Float32Array)(nv * a.itemSize) });
  }
  const info0 = grp.members[0]!.info;
  const extra = (name: string, size: number): AttrData => {
    const d: AttrData = { name, itemSize: size, ctor: Float32Array, normalized: false, data: new Float32Array(nv * size) };
    attrs.set(name, d);
    return d;
  };
  const aLocal = mergeLocal ? extra('aLocal', 3) : null;
  const aOrigin = mergeOrigin ? extra('aOrigin', 3) : null;
  // constant per-vertex parameters: the attribute ARRAYS come from the first member, every member writes its OWN values
  const constAttrs = info0 ? Object.entries(info0.attributes).map(([name, values]) => ({ name, d: extra(name, values.length) })) : [];

  const index = new Uint32Array(ni);
  const vMember = new Uint16Array(nv);
  const pad = new Float32Array(grp.members.length);
  const nrm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  let vo = 0;
  let io = 0;
  grp.members.forEach((c, mi) => {
    const g = c.mesh.geometry;
    const M = c.mesh.matrixWorld;
    nrm.getNormalMatrix(M);
    const pos = g.getAttribute('position');
    const cnt = pos.count;
    // declared (possibly expanded) bounds vs the tight vertex bounds: the padding a merged chunk must keep
    if (!g.boundingBox) g.computeBoundingBox();
    const decl = g.boundingBox!;
    let tx0 = Infinity, ty0 = Infinity, tz0 = Infinity, tx1 = -Infinity, ty1 = -Infinity, tz1 = -Infinity;
    for (let i = 0; i < cnt; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (x < tx0) tx0 = x; if (x > tx1) tx1 = x;
      if (y < ty0) ty0 = y; if (y > ty1) ty1 = y;
      if (z < tz0) tz0 = z; if (z > tz1) tz1 = z;
    }
    const e = M.elements;
    const sc = Math.max(Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!), Math.hypot(e[8]!, e[9]!, e[10]!));
    pad[mi] = Math.max(0, tx0 - decl.min.x, ty0 - decl.min.y, tz0 - decl.min.z, decl.max.x - tx1, decl.max.y - ty1, decl.max.z - tz1) * sc;
    for (const [name, d] of attrs) {
      const a = g.attributes[name];
      if (!a) continue; // extras added below
      const out = d.data;
      const sz = d.itemSize;
      if (name === 'position') {
        for (let i = 0; i < cnt; i++) {
          v.set(a.getX(i), a.getY(i), a.getZ(i)).applyMatrix4(M);
          out[(vo + i) * 3] = v.x; out[(vo + i) * 3 + 1] = v.y; out[(vo + i) * 3 + 2] = v.z;
        }
      } else if (name === 'normal') {
        for (let i = 0; i < cnt; i++) {
          v.set(a.getX(i), a.getY(i), a.getZ(i)).applyMatrix3(nrm).normalize();
          out[(vo + i) * 3] = v.x; out[(vo + i) * 3 + 1] = v.y; out[(vo + i) * 3 + 2] = v.z;
        }
      } else if (isInterleaved(a)) {
        for (let i = 0; i < cnt; i++) for (let k = 0; k < sz; k++) out[(vo + i) * sz + k] = a.getComponent(i, k);
      } else {
        (out as unknown as Float32Array).set((a.array as ArrayLike<number> as Float32Array).subarray(0, cnt * sz), vo * sz);
      }
    }
    const ox = e[12]!, oy = e[13]!, oz = e[14]!;
    for (let i = 0; i < cnt; i++) {
      if (aLocal) { aLocal.data[(vo + i) * 3] = pos.getX(i); aLocal.data[(vo + i) * 3 + 1] = pos.getY(i); aLocal.data[(vo + i) * 3 + 2] = pos.getZ(i); }
      if (aOrigin) { aOrigin.data[(vo + i) * 3] = ox; aOrigin.data[(vo + i) * 3 + 1] = oy; aOrigin.data[(vo + i) * 3 + 2] = oz; }
      for (const ca of constAttrs) {
        const vals = c.info!.attributes[ca.name]!;
        for (let k = 0; k < vals.length; k++) ca.d.data[(vo + i) * vals.length + k] = vals[k]!;
      }
      vMember[vo + i] = mi;
    }
    // a mirrored matrix (negative determinant) flips the front face in three; baked vertices need the winding flipped instead
    const mirrored = M.determinant() < 0;
    const nIdx = g.index ? g.index.count : cnt;
    for (let i = 0; i < nIdx; i++) index[io + i] = (g.index ? g.index.getX(i) : i) + vo;
    if (mirrored) for (let i = 0; i < nIdx; i += 3) { const t = index[io + i + 1]!; index[io + i + 1] = index[io + i + 2]!; index[io + i + 2] = t; }
    io += nIdx;
    vo += cnt;
  });
  return { attrs, index, vertexCount: nv, vMember, pad };
}

export function mergeStaticMeshes(parts: RuntimeParts, skip: Set<THREE.Object3D>): MergeStats {
  const cfg = parts.budget;
  const stats: MergeStats = { candidates: 0, proven: 0, merged: 0, groups: 0, meshesOut: 0, rejected: {}, rejectedNames: {}, skipped: 0, drawsBefore: 0, drawsAfter: 0, sweepMs: 0, mergeMs: 0 };
  const cands = collect(cfg, parts, skip, stats.rejected, stats.rejectedNames);
  stats.candidates = cands.length;
  if (cands.length === 0) return stats;

  // 1. prove staticness
  const t0 = performance.now();
  let stable: Uint8Array;
  try {
    stable = proveStatic(parts, cands.map((c) => c.mesh));
  } catch (e) {
    stats.sweepError = e instanceof Error ? e.message : String(e);
    stats.sweepMs = performance.now() - t0;
    return stats;
  }
  stats.sweepMs = performance.now() - t0;
  const proven = cands.filter((_, i) => stable[i] === 1);
  stats.proven = proven.length;
  stats.rejected['changed in the sweep'] = cands.length - proven.length;
  const changed = (stats.rejectedNames['changed in the sweep'] = [] as string[]);
  cands.forEach((c, i) => { if (stable[i] === 0 && changed.length < 80) changed.push(namePath(c.mesh) || c.mesh.name || '(unnamed)'); });

  // 2. group by (material or palette variant, shadow / layer / render flags, attribute layout)
  const t1 = performance.now();
  const groups = new Map<string, Group>();
  for (const c of proven) {
    const m = c.mesh;
    if (cfg.mergeNoVariant && c.info) c.info = { ...c.info, variant: m.material as THREE.Material, attributes: {}, local: false, origin: false };
    const material = c.info ? c.info.variant : (m.material as THREE.Material);
    const key = `${material.uuid}|${m.castShadow ? 1 : 0}${m.receiveShadow ? 1 : 0}|${m.renderOrder}|${m.layers.mask}|${layoutSig(m.geometry)}|${c.info ? `${c.info.local ? 'l' : ''}${c.info.origin ? 'o' : ''}${Object.keys(c.info.attributes).join(',')}` : ''}`;
    let g = groups.get(key);
    if (!g) { g = { key, material, members: [] }; groups.set(key, g); }
    g.members.push(c);
  }

  const part = parts.partition;
  const out = parts.root;
  const views = viewSamples(parts.ctx.spline, 100);
  let seq = 0;
  for (const grp of groups.values()) {
    const info0 = grp.members[0]!.info;
    const baked = bakeGroup(grp, info0?.local === true, info0?.origin === true);
    const { attrs, index, vertexCount, vMember, pad } = baked;
    const pos = attrs.get('position')!.data;
    const nTri = index.length / 3;
    const triCell = new Int32Array(nTri);
    const cellCount = new Map<number, number>();
    for (let t = 0; t < nTri; t++) {
      const a = index[t * 3]! * 3, b = index[t * 3 + 1]! * 3, c = index[t * 3 + 2]! * 3;
      const cell = part.classify((pos[a]! + pos[b]! + pos[c]!) / 3, (pos[a + 1]! + pos[b + 1]! + pos[c + 1]!) / 3, (pos[a + 2]! + pos[b + 2]!+ pos[c + 2]!) / 3);
      triCell[t] = cell;
      cellCount.set(cell, (cellCount.get(cell) ?? 0) + 1);
    }
    const cells = [...cellCount.keys()].map((id) => ({ id, o: part.order(id), n: cellCount.get(id)! })).sort((x, y) => x.o - y.o);
    interface Pack { first: number; last: number; o0: number; o1: number; n: number }
    const packWith = (span: number): Pack[] => {
      const packs: Pack[] = [];
      let cur: Pack | null = null;
      for (let k = 0; k < cells.length; k++) {
        const c = cells[k]!;
        if (cur && (c.o - cur.o1 > span * 0.7 || c.o - cur.o0 > span)) { packs.push(cur); cur = null; }
        if (!cur) cur = { first: k, last: k, o0: c.o, o1: c.o, n: 0 };
        cur.last = k; cur.o1 = c.o; cur.n += c.n;
      }
      if (cur) packs.push(cur);
      return packs;
    };
    // what each member costs on its own (its world sphere, its cull distance) ...
    const memberCull = new Float32Array(grp.members.length);
    const origItems: Item[] = grp.members.map((c, mi) => {
      const g = c.mesh.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const e = c.mesh.matrixWorld.elements;
      const sc = Math.max(Math.hypot(e[0]!, e[1]!, e[2]!), Math.hypot(e[4]!, e[5]!, e[6]!), Math.hypot(e[8]!, e[9]!, e[10]!));
      const ctr = g.boundingSphere!.center.clone().applyMatrix4(c.mesh.matrixWorld);
      const cull = objectCull(classifyObject(namePath(c.mesh), c.mesh.material as THREE.Material), apparentSize(g) * sc, cfg);
      memberCull[mi] = cull;
      return { x: ctr.x, y: ctr.y, z: ctr.z, r: g.boundingSphere!.radius * sc, cull };
    });
    const origAvg = meanView(origItems, views).draws;
    // ... against each trial chunking: keep the one that draws least over the sample views, if it beats the originals clearly
    interface Trial { packs: Pack[]; packOfCell: Map<number, number>; triPack: Int32Array; cull: Float32Array; avg: number }
    let best: Trial | null = null;
    for (const span of cfg.mergeSpans) {
      const packs = packWith(span);
      const packOfCell = new Map<number, number>();
      packs.forEach((pk, pi) => { for (let k = pk.first; k <= pk.last; k++) packOfCell.set(cells[k]!.id, pi); });
      const triPack = new Int32Array(nTri);
      const bx0 = new Float64Array(packs.length).fill(Infinity), by0 = new Float64Array(packs.length).fill(Infinity), bz0 = new Float64Array(packs.length).fill(Infinity);
      const bx1 = new Float64Array(packs.length).fill(-Infinity), by1 = new Float64Array(packs.length).fill(-Infinity), bz1 = new Float64Array(packs.length).fill(-Infinity);
      const cull = new Float32Array(packs.length);
      for (let t = 0; t < nTri; t++) {
        const p = packOfCell.get(triCell[t]!)!;
        triPack[t] = p;
        const cm = memberCull[vMember[index[t * 3]!]!]!;
        if (cm > cull[p]!) cull[p] = cm;
        for (let e = 0; e < 3; e++) {
          const v = index[t * 3 + e]! * 3;
          const x = pos[v]!, y = pos[v + 1]!, z = pos[v + 2]!;
          if (x < bx0[p]!) bx0[p] = x; if (x > bx1[p]!) bx1[p] = x;
          if (y < by0[p]!) by0[p] = y; if (y > by1[p]!) by1[p] = y;
          if (z < bz0[p]!) bz0[p] = z; if (z > bz1[p]!) bz1[p] = z;
        }
      }
      const padAll = Math.max(...pad, 0);
      const items: Item[] = packs.map((_, p) => ({
        x: (bx0[p]! + bx1[p]!) / 2, y: (by0[p]! + by1[p]!) / 2, z: (bz0[p]! + bz1[p]!) / 2,
        r: Math.hypot(bx1[p]! - bx0[p]!, by1[p]! - by0[p]!, bz1[p]! - bz0[p]!) / 2 + padAll, cull: cull[p]!,
      }));
      const avg = meanView(items, views).draws;
      if (!best || avg < best.avg) best = { packs, packOfCell, triPack, cull, avg };
    }
    const chosen = best as Trial | null;
    if (!chosen || chosen.avg > origAvg * 0.9 || origAvg - chosen.avg < 0.12) { stats.skipped++; continue; }
    const packs = chosen.packs;
    const triPack = chosen.triPack;
    stats.drawsBefore += origAvg;
    stats.drawsAfter += chosen.avg;
    const count = new Int32Array(packs.length);
    for (let t = 0; t < nTri; t++) count[triPack[t]!]!++;
    const start = new Int32Array(packs.length + 1);
    for (let p = 0; p < packs.length; p++) start[p + 1] = start[p]! + count[p]!;
    const fill = start.slice(0, packs.length);
    const order = new Int32Array(nTri);
    for (let t = 0; t < nTri; t++) order[fill[triPack[t]!]!++] = t;
    const remap = new Int32Array(vertexCount).fill(-1);
    const proto = grp.members[0]!.mesh;
    const name = (id: number): string => (part.cellName ? part.cellName(id) : String(id));
    for (let p = 0; p < packs.length; p++) {
      const n = count[p]!;
      const used: number[] = [];
      const idx = new Uint32Array(n * 3);
      for (let k = 0; k < n; k++) {
        const t = order[start[p]! + k]!;
        for (let e = 0; e < 3; e++) {
          const gv = index[t * 3 + e]!;
          let nv = remap[gv]!;
          if (nv < 0) { nv = used.length; remap[gv] = nv; used.push(gv); }
          idx[k * 3 + e] = nv;
        }
      }
      const nv = used.length;
      const geo = new THREE.BufferGeometry();
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      let padMax = 0;
      for (const [attrName, d] of attrs) {
        const sz = d.itemSize;
        const arr = new (d.ctor as unknown as new (n: number) => Float32Array)(nv * sz);
        for (let v = 0; v < nv; v++) {
          const src = used[v]! * sz;
          for (let k = 0; k < sz; k++) arr[v * sz + k] = d.data[src + k]!;
        }
        geo.setAttribute(attrName, new THREE.BufferAttribute(arr, sz, d.normalized));
        if (attrName === 'position') {
          for (let v = 0; v < nv; v++) {
            const x = arr[v * 3]!, y = arr[v * 3 + 1]!, z = arr[v * 3 + 2]!;
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
            if (z < z0) z0 = z; if (z > z1) z1 = z;
          }
        }
      }
      for (let v = 0; v < nv; v++) { const pm = pad[vMember[used[v]!]!]!; if (pm > padMax) padMax = pm; remap[used[v]!] = -1; }
      geo.setIndex(new THREE.BufferAttribute(nv < 65536 ? Uint16Array.from(idx) : idx, 1));
      const box = new THREE.Box3(new THREE.Vector3(x0 - padMax, y0 - padMax, z0 - padMax), new THREE.Vector3(x1 + padMax, y1 + padMax, z1 + padMax));
      geo.boundingBox = box;
      geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const pk = packs[p]!;
      const label = pk.first === pk.last ? name(cells[pk.first]!.id) : `${name(cells[pk.first]!.id)}..${name(cells[pk.last]!.id)}`;
      const mesh = new THREE.Mesh(geo, grp.material);
      if (info0 && !info0.identityOnly) {
        // fx variants never read the object's own transform: keep the geometry relative to the chunk centre and put the object
        // there, so transparent sorting still sees a position near its content (not the world origin)
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
        const pa = geo.getAttribute('position') as THREE.BufferAttribute;
        for (let v = 0; v < pa.count; v++) pa.setXYZ(v, pa.getX(v) - cx, pa.getY(v) - cy, pa.getZ(v) - cz);
        pa.needsUpdate = true;
        box.translate(new THREE.Vector3(-cx, -cy, -cz));
        geo.boundingBox = box;
        geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
        mesh.position.set(cx, cy, cz);
      }
      mesh.name = `merged:${grp.material.name || grp.material.type}:${label}#${seq++}`;
      mesh.castShadow = proto.castShadow;
      mesh.receiveShadow = proto.receiveShadow;
      mesh.renderOrder = proto.renderOrder;
      mesh.layers.mask = proto.layers.mask;
      mesh.userData.cullDist = chosen.cull[p]!;
      mesh.userData.cullDerived = true; // from this budget config already: the view-distance scale must not apply twice
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      out.add(mesh);
      stats.meshesOut++;
    }
    for (const c of grp.members) {
      c.mesh.removeFromParent();
      if (!parts.leftovers.includes(c.mesh.geometry)) parts.leftovers.push(c.mesh.geometry);
    }
    stats.merged += grp.members.length;
    stats.groups++;
  }
  stats.mergeMs = performance.now() - t1;
  return stats;
}
