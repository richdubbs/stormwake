/**
 * Reusable sculpted components. Each helper builds geometry in the REST pose and adds it to the
 * CraftBuilder (with material group / code / rig part), so craft files read like a parts list.
 * All dimensions are metres in the hull rest frame (bow -Z, +X starboard, +Y up).
 */
import * as THREE from 'three/webgpu';
import type { CraftBuilder } from './craftBuilder';
import { EmissiveCode, LED_SEGMENTS, PaintCode, TrimCode } from './codes';
import { xf } from './grid';
import { ROOT, type PartId } from './rig';
import { capsuleZ, cylinderZ, ellipsoid, fuselage, lathe, pillow, superEllipsoid, torusZ, tube, wing } from './shapes';
import { bump, type Knots, type V3 } from './spline';

// ───────────────────────────── canopy + pilot + dash ─────────────────────────────

export interface CanopyOpts {
  /** Centre of the canopy base on the deck. */
  at: V3;
  length: number;
  width: number;
  height: number;
  part?: PartId;
  /** 0..1: how raked / low the windscreen is. */
  rake?: number;
  /** Visor / interior glow handled by the glow colour; seat + pilot added when true (default). */
  pilot?: boolean;
  /** Frame (coaming) colour code in trim. */
  frameCode?: number;
}

/**
 * Recessed smoked-glass fighter canopy with coaming, glowing dash and a helmeted pilot silhouette.
 * The glass is its own mesh group; the interior is real geometry so the pilot reads through the tint.
 */
export function canopy(c: CraftBuilder, o: CanopyOpts): void {
  const [cx, cy, cz] = o.at;
  const part = o.part ?? ROOT;
  const { length: Lc, width: Wc, height: Hc } = o;
  const rake = o.rake ?? 0.5;
  const around = c.seg(16, 10);

  // glass bubble: front windscreen raked, long tapering tail
  const stations = 9;
  const profile: Knots = [[0, 0.0], [0.07, 0.34], [0.18, 0.62 + 0.12 * (1 - rake)], [0.4, 0.97], [0.6, 1.0], [0.82, 0.62], [0.94, 0.28], [1, 0.0]];
  const widthK: Knots = [[0, 0.05], [0.08, 0.5], [0.25, 0.86], [0.5, 1.0], [0.72, 0.82], [0.92, 0.42], [1, 0.08]];
  const sts = [];
  for (let i = 0; i < stations; i++) {
    const t = i / (stations - 1);
    const h = kn(profile, t) * Hc;
    const w = kn(widthK, t) * Wc * 0.5;
    sts.push({ z: cz - Lc / 2 + t * Lc, cx, cy: cy + h * 0.38 - 0.02, rx: Math.max(w, 0.01), rt: Math.max(h * 0.62, 0.012), rb: Math.max(h * 0.38 + 0.02, 0.02), n: 2.7 });
  }
  c.add('glass', fuselage({ stations: sts, around, subdivide: c.hero ? 1 : 0 }), { part });

  // coaming (carbon): a raised oval rim sitting on the deck, recessing the glass
  const rim: V3[] = [];
  const rimSeg = c.seg(14, 10);
  for (let i = 0; i <= rimSeg; i++) {
    const a = (i / rimSeg) * Math.PI * 2;
    const t = (Math.sin(a - Math.PI / 2) + 1) / 2; // 0 front .. 1 rear
    const w = kn(widthK, t) * Wc * 0.5 + 0.03;
    rim.push([cx + Math.cos(a) * (w + 0.0), cy + 0.01, cz + Math.sin(a) * Lc * 0.5 * 1.02]);
  }
  c.add('trim', tube({ path: rim, radius: 0.045, radial: c.seg(8, 6), along: 1 }), { part, code: o.frameCode ?? TrimCode.CARBON });

  // interior: tub floor, seat, dash, pilot
  c.add('trim', pillow(Wc * 0.82, 0.05, Lc * 0.8, 0.9, 3, { pos: [cx, cy + 0.02, cz + 0.02] }), { part, code: TrimCode.MATTE });
  // dash hood + screens (front)
  const dashZ = cz - Lc * 0.30;
  c.add('trim', ellipsoid(Wc * 0.36, 0.1, 0.22, c.seg(10, 8), { pos: [cx, cy + 0.17, dashZ], rot: [0.28, 0, 0] }), { part, code: TrimCode.CARBON });
  // screens sit ON the hood surface (the hood top is at ~cy + 0.27), not inside it
  c.add('emissive', pillow(Wc * 0.30, 0.014, 0.14, 0.6, 2, { pos: [cx, cy + 0.292, dashZ + 0.03], rot: [0.28, 0, 0] }), { part, code: EmissiveCode.DASH });
  c.add('emissive', pillow(Wc * 0.09, 0.014, 0.09, 0.6, 2, { pos: [cx + Wc * 0.2, cy + 0.272, dashZ + 0.05], rot: [0.28, 0, 0] }), { part, code: EmissiveCode.DASH });
  c.add('emissive', pillow(Wc * 0.09, 0.014, 0.09, 0.6, 2, { pos: [cx - Wc * 0.2, cy + 0.272, dashZ + 0.05], rot: [0.28, 0, 0] }), { part, code: EmissiveCode.DASH });
  // steering yoke
  c.add('trim', torusZ(0.1, 0.014, 5, c.seg(14, 10), { pos: [cx, cy + 0.27, dashZ + 0.26], rot: [-0.7, 0, 0] }), { part, code: TrimCode.MATTE });
  if (o.pilot === false) return;
  // The pilot sits low in the tub (the lower body is hidden by the deck). Full size the helmet top is ~0.68 m above
  // the base, so the whole pilot is scaled down to stay inside shorter glass (never pokes through the canopy).
  const px = cx;
  const pz = cz + Lc * 0.04;
  const k = Math.min(1, Math.max(0.5, (Hc - 0.06) / 0.68));
  const addP = (group: 'trim' | 'paint', g: THREE.BufferGeometry, code: number): void => {
    xf(g, { pos: [-px, -cy, -pz] });
    xf(g, { scale: k });
    xf(g, { pos: [px, cy, pz] });
    c.add(group, g, { part, code });
  };
  // bucket seat (smaller than before so the pilot is not sitting in an egg), then a more human figure:
  // pelvis, torso, neck, wide shoulders, upper arms to the yoke, helmet with a distinct visor band
  addP('trim', ellipsoid(Wc * 0.2, 0.11, 0.24, c.seg(10, 8), { pos: [px, cy + 0.07, pz + 0.2], rot: [-0.25, 0, 0] }), TrimCode.CARBON);
  addP('trim', ellipsoid(0.15, 0.1, 0.14, c.seg(10, 8), { pos: [px, cy + 0.15, pz + 0.12] }), TrimCode.SUIT); // pelvis
  addP('trim', ellipsoid(0.15, 0.2, 0.12, c.seg(12, 8), { pos: [px, cy + 0.28, pz + 0.1], rot: [0.14, 0, 0] }), TrimCode.SUIT);
  addP('trim', ellipsoid(0.24, 0.065, 0.085, c.seg(10, 8), { pos: [px, cy + 0.41, pz + 0.085] }), TrimCode.SUIT); // shoulders
  addP('trim', capsuleZ(0.04, 0.09, 6, { pos: [px, cy + 0.465, pz + 0.07], rot: [Math.PI / 2, 0, 0] }), TrimCode.SUIT); // neck
  for (const sx of [-1, 1]) {
    addP('trim', capsuleZ(0.04, 0.4, 6, { pos: [px + sx * 0.19, cy + 0.33, pz - 0.1], rot: [-0.5, sx * 0.1, 0] }), TrimCode.SUIT);
  }
  addP('paint', ellipsoid(0.105, 0.115, 0.125, c.seg(14, 10), { pos: [px, cy + 0.545, pz + 0.05] }), PaintCode.HELMET);
  addP('trim', ellipsoid(0.098, 0.04, 0.075, c.seg(10, 8), { pos: [px, cy + 0.545, pz - 0.05] }), TrimCode.VISOR);
}

function kn(k: Knots, t: number): number {
  for (let i = 0; i < k.length - 1; i++) {
    if (t <= k[i + 1][0]) {
      const s = (t - k[i][0]) / Math.max(1e-6, k[i + 1][0] - k[i][0]);
      const e = s * s * (3 - 2 * s);
      return k[i][1] + (k[i + 1][1] - k[i][1]) * e;
    }
  }
  return k[k.length - 1][1];
}

// ───────────────────────────── 12-segment transom boost bar ─────────────────────────────

export interface LedBarOpts {
  /** Centre of the bar on the transom face. */
  at: V3;
  width: number;
  height?: number;
  /** Rise of the outer segments (a gentle smile). */
  curve?: number;
  part?: PartId;
  /** Yaw each segment follows the curve by this factor. */
  bezel?: boolean;
}

/** Diegetic fuel gauge: 12 emissive segments (aux.x = index) driven by fuel01 in the shader. */
export function ledBar(c: CraftBuilder, o: LedBarOpts): void {
  const [bx, by, bz] = o.at;
  const h = o.height ?? 0.07;
  const part = o.part ?? ROOT;
  const pitch = o.width / LED_SEGMENTS;
  const curve = o.curve ?? 0.04;
  if (o.bezel !== false) {
    c.add('trim', pillow(o.width + 0.07, h + 0.07, 0.035, 0.7, 3, { pos: [bx, by + curve * 0.4, bz - 0.012] }), { part, code: TrimCode.MATTE });
  }
  for (let i = 0; i < LED_SEGMENTS; i++) {
    const u = (i + 0.5) / LED_SEGMENTS * 2 - 1; // -1..1
    const x = bx + u * (o.width / 2 - pitch / 2);
    const y = by + curve * u * u;
    const g = pillow(pitch * 0.8, h, 0.03, 0.8, c.hero ? 2 : 1.5, { pos: [x, y, bz + 0.004], rot: [0, 0, -u * curve * 1.4] });
    c.add('emissive', g, { part, code: EmissiveCode.LED, aux: [i, 0] });
  }
}

// ───────────────────────────── nozzle bell + plume ─────────────────────────────

export interface NozzleBellOpts {
  /** Exit centre. */
  at: V3;
  radius: number;
  length: number;
  part?: PartId;
  /** Plume length at full overdrive; 0 for none. */
  plumeLength?: number;
  rings?: number;
  shock?: number;
  /** Outer shell material. */
  code?: number;
  /** Direction: +Z (aft) by default. */
  dir?: V3;
}

/** Surface-piercing exhaust nozzle bell (outer shell, glowing throat) that also registers the nozzle anchor and plume. */
export function nozzleBell(c: CraftBuilder, o: NozzleBellOpts): void {
  const part = o.part ?? ROOT;
  const [x, y, z] = o.at;
  const r = o.radius;
  const len = o.length;
  const segs = c.seg(16, 10);
  const dir = o.dir ?? [0, 0, 1];
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...dir).normalize());
  const place = { pos: [x, y, z] as V3 };
  const orient = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    g.applyQuaternion(q);
    return xf(g, place);
  };
  // outer shell: throat neck flaring to the exit lip, with a rolled lip ring
  const shell = lathe({
    profile: [[-len, r * 0.78], [-len * 0.7, r * 0.7], [-len * 0.35, r * 0.8], [-len * 0.08, r * 0.97], [0, r * 1.04, true], [0.012, r * 0.98, true]],
    segs, capEnd: false,
  });
  c.add('trim', orient(shell), { part, code: o.code ?? TrimCode.TITANIUM });
  // inner liner (faces inward) in heat-tinted steel
  const inner = lathe({
    profile: [[-len * 0.98, r * 0.5], [-len * 0.6, r * 0.62], [-len * 0.2, r * 0.82], [0.0, r * 0.95]],
    segs, flip: true,
  });
  c.add('trim', orient(inner), { part, code: TrimCode.WARM_STEEL });
  // glowing throat disc
  const throat = lathe({ profile: [[-len * 0.62, r * 0.01], [-len * 0.62, r * 0.52]], segs: c.seg(14, 8), flip: true }); // faces aft (+Z)
  c.add('emissive', orient(throat), { part, code: EmissiveCode.HOT });
  if ((o.plumeLength ?? 0) > 0) {
    c.nozzle({ pos: o.at, part, radius: r * 0.92, length: o.plumeLength as number, rings: o.rings, shock: o.shock, dir });
  } else {
    c.nozzle({ pos: o.at, part, radius: r, length: 0, dir, noPlume: true });
  }
}

// ───────────────────────────── intake scoop ─────────────────────────────

export interface ScoopOpts {
  /** Centre of the mouth. */
  at: V3;
  width: number;
  height: number;
  /** Depth the scoop reaches into the hull (aft). */
  depth: number;
  part?: PartId;
  /** Roll of the mouth (rad) so a flank scoop can follow the hull tumblehome. */
  roll?: number;
  /** Yaw of the duct (rad). */
  yaw?: number;
  glow?: boolean;
  lipCode?: number;
}

/** Sculpted air intake: bright-lipped mouth, dark swallowing duct, optional glowing inner vanes. */
export function scoop(c: CraftBuilder, o: ScoopOpts): void {
  const part = o.part ?? ROOT;
  const [x, y, z] = o.at;
  const w = o.width / 2;
  const h = o.height / 2;
  const t: { pos: V3; rot: V3 } = { pos: [x, y, z], rot: [0, o.yaw ?? 0, o.roll ?? 0] };
  const sts = [
    { z: 0.0, rx: w * 1.0, rt: h * 0.9, rb: h * 1.0, n: 3.2 },
    { z: o.depth * 0.25, rx: w * 0.9, rt: h * 0.85, rb: h * 0.92, n: 3.0 },
    { z: o.depth * 0.7, rx: w * 0.55, rt: h * 0.55, rb: h * 0.6, n: 2.4 },
    { z: o.depth, rx: w * 0.05, rt: h * 0.05, rb: h * 0.05, n: 2 },
  ];
  // swallowing duct (inside surface faces inward)
  const duct = fuselage({ stations: sts, around: c.seg(14, 10), flip: true });
  c.add('trim', xf(duct, t), { part, code: TrimCode.MATTE });
  // lip: a tube ring around the mouth
  const ringPts: V3[] = [];
  const nr = c.seg(14, 10);
  for (let i = 0; i <= nr; i++) {
    const a = (i / nr) * Math.PI * 2;
    ringPts.push([Math.cos(a) * w * 1.04, Math.sin(a) * h * 1.04, 0]);
  }
  const lip = tube({ path: ringPts, radius: Math.min(w, h) * 0.12, radial: c.seg(8, 6), along: 1 });
  c.add('trim', xf(lip, t), { part, code: o.lipCode ?? TrimCode.CARBON });
  if (o.glow !== false) {
    // glowing inner vanes (three curved fins)
    for (let k = -1; k <= 1; k++) {
      const vane = wing({ span: h * 1.2, rootChord: o.depth * 0.5, tipChord: o.depth * 0.3, thickness: 0.05, stations: 4, half: 4, flat: true });
      xf(vane, { rot: [0, 0, Math.PI / 2], pos: [k * w * 0.38, -h * 0.55, o.depth * 0.08] });
      c.add('emissive', xf(vane, t), { part, code: EmissiveCode.RAMP, aux: [0.25, 3.6] });
    }
  }
}

// ───────────────────────────── struts, conduits, fans ─────────────────────────────

/** Hydraulic strut between two points: carbon sleeve + chrome rod (rod is returned on its own part if given). */
export function strut(c: CraftBuilder, a: V3, b: V3, radius: number, sleevePart: PartId, rodPart: PartId = sleevePart): void {
  const mid: V3 = [a[0] + (b[0] - a[0]) * 0.52, a[1] + (b[1] - a[1]) * 0.52, a[2] + (b[2] - a[2]) * 0.52];
  c.add('trim', tube({ path: [a, mid], radius, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { part: sleevePart, code: TrimCode.CARBON });
  c.add('trim', tube({ path: [mid, b], radius: radius * 0.55, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { part: rodPart, code: TrimCode.CHROME });
}

/** Glowing energy conduit along a path (emissive RAMP: 0.2 -> 4.5 HDR with the morph). `along` = samples per path segment (lower it on long runs to save triangles). */
export function conduit(c: CraftBuilder, path: ReadonlyArray<V3>, radius: number, part: PartId = ROOT, peak = 4.5, along = 3): void {
  c.add('emissive', tube({ path, radius, radial: c.seg(6, 5), along, capStart: true, capEnd: true }), { part, code: EmissiveCode.RAMP, aux: [0.2, peak] });
}

export interface FanOpts {
  at: V3;
  radius: number;
  hubRadius?: number;
  blades?: number;
  chord?: number;
  part: PartId;
  /** Axis the fan faces: its blades lie in the XY plane, axis = Z (default). */
  glowTips?: boolean;
}

/** Turbine fan: hub + N twisted blades facing +/-Z. Give the part a `spin` to make it turn. */
export function fan(c: CraftBuilder, o: FanOpts): void {
  const n = o.blades ?? (c.hero ? 14 : 9);
  const hub = o.hubRadius ?? o.radius * 0.22;
  const [x, y, z] = o.at;
  c.add('trim', ellipsoid(hub, hub, hub * 1.4, c.seg(12, 8), { pos: [x, y, z] }), { part: o.part, code: TrimCode.TITANIUM });
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const blade = wing({
      span: o.radius - hub * 0.7, rootChord: (o.chord ?? o.radius * 0.28), tipChord: (o.chord ?? o.radius * 0.28) * 0.6,
      thickness: 0.06, twist: 0.65, stations: 3, half: 4,
    });
    // wing is along +X; rotate its chord axis (Z) -> blade thickness axis, then spin around Z
    xf(blade, { pos: [hub * 0.7, 0, -(o.chord ?? o.radius * 0.28) / 2], axisAngle: [[0, 0, 1], a] });
    xf(blade, { pos: [x, y, z] });
    c.add('trim', blade, { part: o.part, code: TrimCode.GUNMETAL });
    if (o.glowTips && c.hero) {
      const tip = ellipsoid(o.radius * 0.05, o.radius * 0.05, o.radius * 0.05, 5, { pos: [Math.cos(a) * o.radius * 0.96 + x, Math.sin(a) * o.radius * 0.96 + y, z] });
      c.add('emissive', tip, { part: o.part, code: EmissiveCode.RAMP, aux: [0.5, 5] });
    }
  }
}

// ───────────────────────────── small helpers ─────────────────────────────

/** Sponson / needle float: tapering superelliptic body along Z. */
export function needle(c: CraftBuilder, o: { at: V3; length: number; radius: number; part?: PartId; code?: number; group?: 'paint' | 'trim'; flatBottom?: boolean }): void {
  const [x, y, z] = o.at;
  const r = o.radius;
  const sts = [0, 0.1, 0.3, 0.6, 0.85, 1].map((t, i) => {
    const k = [0.05, 0.55, 0.95, 1.0, 0.85, 0.5][i];
    return { z: z - o.length / 2 + t * o.length, cx: x, cy: y, rx: r * k, rt: r * k * 0.9, rb: r * k * (o.flatBottom ? 0.7 : 1), n: 2.4 };
  });
  c.add(o.group ?? 'paint', fuselage({ stations: sts, around: c.seg(14, 9), subdivide: c.hero ? 1 : 0, capEnd: true }), { part: o.part, code: o.code ?? PaintCode.LIVERY });
}

export { bump, superEllipsoid, cylinderZ };
