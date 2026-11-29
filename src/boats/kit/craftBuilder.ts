/**
 * CraftBuilder: the object every craft file receives. It collects geometry per material group (one
 * merged mesh per group, so a craft is ~5 draw calls), per-vertex rig part ids and material codes,
 * the rig itself, plumes and anchors, then `finalize()` produces typed-array BufferGeometries.
 */
import * as THREE from 'three/webgpu';
import type { BoatSpec } from '../../core/types';
import { xf, xfMatrix, mirrorX, type Xf } from './grid';
import { lathe, torusZ } from './shapes';
import { bump } from './spline';
import type { V3 } from './spline';
import { Rig, ROOT, type PartId, type PartOpts, type RigPart } from './rig';
import { MAT_GROUPS, PlumeCode, type MatGroup } from './codes';

export interface AddOpts {
  part?: PartId;
  /** Sub-material code for the group (see codes.ts). */
  code?: number;
  /** emissive: (idle, peak) or (ledIndex, 0). */
  aux?: readonly [number, number];
}

export interface AnchorDef {
  kind: 'nozzle' | 'stern' | 'chineL' | 'chineR' | 'cockpit';
  pos: V3;
  dir?: V3;
  part: PartId;
  /** Index into `plumes` for nozzles. */
  plume?: number;
}

export interface NozzleDef {
  /** Exit centre in the rest frame. */
  pos: V3;
  part?: PartId;
  radius: number;
  /** Full plume length at full overdrive (m). */
  length: number;
  /** Plume direction, default +Z (aft). */
  dir?: V3;
  /** Plasma rings ahead of the core (Corsair). */
  rings?: number;
  /** Number of shock diamonds along the core. */
  shock?: number;
  /** Skip the plume entirely (anchor only). */
  noPlume?: boolean;
}

export interface PlumeInfo { part: PartId; length: number; radius: number; shock: number }

export interface CraftBuild {
  geometries: Partial<Record<MatGroup, THREE.BufferGeometry>>;
  rig: Rig;
  anchors: AnchorDef[];
  plumes: PlumeInfo[];
  /** Rest-pose bounding box of everything except plumes. */
  bounds: THREE.Box3;
}

interface Accum {
  pos: number[];
  nor: number[];
  uv: number[];
  part: number[];
  code: number[];
  aux: number[];
  idx: number[];
  center: number[];
  origin: number[];
}

const newAccum = (): Accum => ({ pos: [], nor: [], uv: [], part: [], code: [], aux: [], idx: [], center: [], origin: [] });

export class CraftBuilder {
  readonly rig = new Rig();
  readonly L: number;
  readonly B: number;
  /** Tessellation multiplier: 1 for 'rival', 1.6 for 'hero'. */
  readonly q: number;
  readonly hero: boolean;
  readonly anchors: AnchorDef[] = [];
  readonly plumes: PlumeInfo[] = [];
  private readonly acc: Record<MatGroup, Accum> = {
    paint: newAccum(), trim: newAccum(), glass: newAccum(), emissive: newAccum(), plume: newAccum(), haze: newAccum(),
  };
  private readonly partBox: { min: THREE.Vector3; max: THREE.Vector3; n: number }[] = [];
  private readonly _v = new THREE.Vector3();

  constructor(readonly spec: BoatSpec, readonly detail: 'hero' | 'rival') {
    this.L = spec.length;
    this.B = spec.beam;
    this.hero = detail === 'hero';
    this.q = this.hero ? 1.6 : 1;
    this.partBox.push(newBox());
  }

  /** Scale a tessellation count by detail level (never below `min`). */
  seg(n: number, min = 3): number {
    return Math.max(min, Math.round(n * this.q));
  }

  // ───────────── rig ─────────────

  part(o: PartOpts): PartId {
    const id = this.rig.addPart(o);
    this.partBox.push(newBox());
    return id;
  }

  /**
   * Create a mirrored pair of parts. `o` describes the STARBOARD (+X) side; the port side is the mirror
   * image (pivot.x, slide.x negated; rotation axis reflected). Names get an 'R' / 'L' suffix.
   */
  pair(o: PartOpts & { parentPair?: { R: PartId; L: PartId } }): { R: PartId; L: PartId } {
    const { parentPair, ...rest } = o;
    const R = this.part({ ...rest, name: `${o.name}R`, parent: parentPair ? parentPair.R : o.parent });
    const mir = mirrorOpts(rest);
    const L = this.part({ ...mir, name: `${o.name}L`, parent: parentPair ? parentPair.L : o.parent });
    return { R, L };
  }

  // ───────────── geometry ─────────────

  /** Add a geometry (consumed: it is read once, then discarded by the caller). */
  add(group: MatGroup, g: THREE.BufferGeometry, o: AddOpts = {}): void {
    const a = this.acc[group];
    const part = o.part ?? ROOT;
    const code = o.code ?? 0;
    const aux0 = o.aux?.[0] ?? 0;
    const aux1 = o.aux?.[1] ?? 0;
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    const t = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const base = a.pos.length / 3;
    const box = this.partBox[part];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      a.pos.push(x, y, z);
      a.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      a.uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
      a.part.push(part);
      a.code.push(code);
      a.aux.push(aux0, aux1);
      if (group === 'plume' || group === 'haze') { a.center.push(0, 0, 0); a.origin.push(0, 0, 0); }
      if (group !== 'plume' && group !== 'haze') {
        box.min.x = Math.min(box.min.x, x); box.min.y = Math.min(box.min.y, y); box.min.z = Math.min(box.min.z, z);
        box.max.x = Math.max(box.max.x, x); box.max.y = Math.max(box.max.y, y); box.max.z = Math.max(box.max.z, z);
        box.n++;
      }
    }
    const ix = g.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) a.idx.push(base + ix.getX(i));
    else for (let i = 0; i < p.count; i++) a.idx.push(base + i);
    g.dispose();
  }

  /** Add a geometry and its X-mirror, both on the same part (for static or centre-line symmetric pieces). */
  addMirrored(group: MatGroup, g: THREE.BufferGeometry, o: AddOpts = {}): void {
    const m = mirrorX(g);
    this.add(group, g, o);
    this.add(group, m, o);
  }

  /** Add `g` (authored on the STARBOARD side) to pair.R and its mirror to pair.L. */
  addPair(group: MatGroup, g: THREE.BufferGeometry, pair: { R: PartId; L: PartId }, o: Omit<AddOpts, 'part'> = {}): void {
    const m = mirrorX(g);
    this.add(group, g, { ...o, part: pair.R });
    this.add(group, m, { ...o, part: pair.L });
  }

  // ───────────── anchors ─────────────

  sternAnchor(pos: V3, part: PartId = ROOT): void { this.anchors.push({ kind: 'stern', pos, part }); }
  /** Spray anchors on the chine lines. `part`: bind to a rig part when the hull itself moves (e.g. a lifting body). */
  chines(left: V3, right: V3, part: PartId = ROOT): void {
    this.anchors.push({ kind: 'chineL', pos: left, part });
    this.anchors.push({ kind: 'chineR', pos: right, part });
  }
  /** Bow camera mount: about 0.9 m above the foredeck, just ahead of the canopy. `part`: bind to a moving hull part. */
  cockpit(pos: V3, part: PartId = ROOT): void { this.anchors.push({ kind: 'cockpit', pos, part }); }

  /**
   * Register a nozzle (exhaust anchor) and generate its Overdrive plume: layered additive cones
   * (white-hot core, glow-colour mid, faint outer) with shock-diamond data baked into the vertices.
   * The plume rides the nozzle's rig part.
   */
  nozzle(d: NozzleDef): number {
    const part = d.part ?? ROOT;
    const dir = d.dir ?? [0, 0, 1];
    const plumeIdx = d.noPlume ? -1 : this.plumes.length;
    this.anchors.push({ kind: 'nozzle', pos: d.pos, dir, part, plume: plumeIdx });
    if (d.noPlume) return -1;
    const shock = d.shock ?? 5;
    this.plumes.push({ part, length: d.length, radius: d.radius, shock });

    // Orientation: local +Z -> dir.
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...dir).normalize());
    m.compose(new THREE.Vector3(...d.pos), q, new THREE.Vector3(1, 1, 1));

    const layers: { code: number; rScale: number; lScale: number }[] = this.hero
      ? [{ code: PlumeCode.OUTER, rScale: 1.0, lScale: 1.0 }, { code: PlumeCode.MID, rScale: 0.7, lScale: 0.86 }, { code: PlumeCode.CORE, rScale: 0.38, lScale: 0.62 }]
      : [{ code: PlumeCode.OUTER, rScale: 1.0, lScale: 1.0 }, { code: PlumeCode.CORE, rScale: 0.5, lScale: 0.7 }];
    const rows = this.seg(9, 6);
    const segs = this.seg(10, 8);
    for (const ly of layers) {
      const prof: [number, number][] = [];
      for (let i = 0; i < rows; i++) {
        const u = i / (rows - 1);
        const r = d.radius * ly.rScale * (0.92 + 0.38 * bump(Math.min(1, u * 1.5) * 0.8) ) * (1 - Math.pow(u, 1.6)) + 1e-4;
        prof.push([u * d.length * ly.lScale, r]);
      }
      const g = lathe({ profile: prof, segs });
      this.addPlumeGeometry('plume', g, part, ly.code, m, d.pos, shock);
    }
    for (let k = 0; k < (d.rings ?? 0); k++) {
      const zr = d.length * (0.12 + 0.18 * k);
      const g = torusZ(d.radius * (1.1 + 0.04 * k), d.radius * 0.17, 8, this.seg(20, 14));
      xf(g, { pos: [0, 0, zr] });
      this.addPlumeGeometry('plume', g, part, PlumeCode.RING, m, d.pos, shock);
    }
    if (this.hero) {
      // heat shimmer: a wide, soft, flattened cone trailing the plume (distorts the framebuffer behind it)
      const hr = this.seg(8, 6);
      const hp: [number, number][] = [];
      for (let i = 0; i < hr; i++) {
        const u = i / (hr - 1);
        hp.push([u * d.length * 1.5, d.radius * (1.1 + 1.6 * Math.sin(Math.min(1, u * 1.3) * Math.PI * 0.5)) * (1 - 0.35 * u * u) + 1e-4]);
      }
      this.addPlumeGeometry('haze', lathe({ profile: hp, segs: this.seg(12, 10) }), part, 0, m, d.pos, shock);
    }
    return plumeIdx;
  }

  private addPlumeGeometry(group: 'plume' | 'haze', g: THREE.BufferGeometry, part: PartId, code: number, m: THREE.Matrix4, origin: V3, shock = 5): void {
    // Axis point per vertex (local): (0, 0, z) for lathe/torus about Z; torus ring centre is (0,0,z-mean) so
    // use the vertex z (the radial vector is then x,y which is correct for rings around the axis).
    const a = this.acc[group];
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const base = a.center.length / 3;
    this.add(group, g.clone(), { part, code, aux: [shock, 0] }); // aux.x = number of shock diamonds
    // fix up center/origin + transform positions/normals into rest frame
    const nrm = new THREE.Matrix3().getNormalMatrix(m);
    const v = this._v;
    for (let i = 0; i < p.count; i++) {
      const o3 = (base + i) * 3;
      const lx = a.pos[o3], ly = a.pos[o3 + 1], lz = a.pos[o3 + 2];
      v.set(0, 0, lz).applyMatrix4(m);
      a.center[o3] = v.x; a.center[o3 + 1] = v.y; a.center[o3 + 2] = v.z;
      a.origin[o3] = origin[0]; a.origin[o3 + 1] = origin[1]; a.origin[o3 + 2] = origin[2];
      v.set(lx, ly, lz).applyMatrix4(m);
      a.pos[o3] = v.x; a.pos[o3 + 1] = v.y; a.pos[o3 + 2] = v.z;
      v.set(a.nor[o3], a.nor[o3 + 1], a.nor[o3 + 2]).applyMatrix3(nrm).normalize();
      a.nor[o3] = v.x; a.nor[o3 + 1] = v.y; a.nor[o3 + 2] = v.z;
    }
    g.dispose();
  }

  /** Convenience: compose a transform matrix (for crafts that need it). */
  matrix(t: Xf): THREE.Matrix4 { return xfMatrix(t, new THREE.Matrix4()); }

  // ───────────── finalize ─────────────

  finalize(): CraftBuild {
    const geometries: Partial<Record<MatGroup, THREE.BufferGeometry>> = {};
    const bounds = new THREE.Box3();
    bounds.makeEmpty();
    for (const grp of MAT_GROUPS) {
      const a = this.acc[grp];
      if (a.idx.length === 0) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(a.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(a.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(a.uv, 2));
      g.setAttribute('aPart', new THREE.Float32BufferAttribute(a.part, 1));
      g.setAttribute('aCode', new THREE.Float32BufferAttribute(a.code, 1));
      g.setAttribute('aAux', new THREE.Float32BufferAttribute(a.aux, 2));
      if (grp === 'plume' || grp === 'haze') {
        g.setAttribute('aCenter', new THREE.Float32BufferAttribute(a.center, 3));
        g.setAttribute('aOrigin', new THREE.Float32BufferAttribute(a.origin, 3));
      }
      g.setIndex(a.idx.length > 65535 * 3 ? new THREE.Uint32BufferAttribute(a.idx, 1) : new THREE.Uint16BufferAttribute(a.idx, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      geometries[grp] = g;
      if (grp !== 'plume' && grp !== 'haze' && g.boundingBox) bounds.union(g.boundingBox);
    }

    // Per-part statistics: rest centre / radius and maximum displacement at morph = 1.
    const rig = this.rig;
    rig.resetSpin();
    rig.evaluate(1, 0, 0, 0);
    const v = new THREE.Vector3();
    const w = new THREE.Vector3();
    for (let i = 0; i < rig.parts.length; i++) {
      const box = this.partBox[i];
      const pt: RigPart = rig.parts[i];
      pt.vertexCount = box.n;
      if (box.n > 0) {
        pt.restCentre.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2);
        pt.restRadius = v.copy(box.max).sub(box.min).length() / 2;
      }
    }
    for (const grp of MAT_GROUPS) {
      const g = geometries[grp];
      if (!g || grp === 'plume' || grp === 'haze') continue;
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      const prt = g.getAttribute('aPart') as THREE.BufferAttribute;
      for (let k = 0; k < pos.count; k++) {
        const id = prt.getX(k);
        if (id === 0) continue;
        v.fromBufferAttribute(pos, k);
        w.copy(v).applyMatrix4(rig.matrices[id]);
        const d = w.distanceTo(v);
        if (d > rig.parts[id].maxDisplacement) rig.parts[id].maxDisplacement = d;
      }
    }
    rig.evaluate(0, 0, 0, 0);
    return { geometries, rig, anchors: this.anchors, plumes: this.plumes, bounds };
  }
}

function newBox(): { min: THREE.Vector3; max: THREE.Vector3; n: number } {
  return { min: new THREE.Vector3(Infinity, Infinity, Infinity), max: new THREE.Vector3(-Infinity, -Infinity, -Infinity), n: 0 };
}

function mirrorOpts(o: Omit<PartOpts, 'parent'> & { parent?: PartId }): PartOpts {
  const mv = (v: V3 | undefined): V3 | undefined => (v ? [-v[0], v[1], v[2]] : undefined);
  const ma = (v: V3 | undefined): V3 | undefined => (v ? [v[0], -v[1], -v[2]] : undefined);
  return {
    ...o,
    pivot: mv(o.pivot),
    slide: mv(o.slide),
    axis: ma(o.axis),
    spin: o.spin ? { axis: ma(o.spin.axis) as V3, rate: o.spin.rate } : undefined,
    steer: o.steer ? { axis: ma(o.steer.axis) as V3, angle: o.steer.angle } : undefined,
  };
}
