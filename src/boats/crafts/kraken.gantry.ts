/**
 * KRAKEN-9 gantry: the heavy swing arm that carries each nacelle (hazard hinge column on the hull deck, lofted truss arm with
 * collars and a hydraulic ram, hinge block on the nacelle flank) and the aft four-bar brace link.
 * Authored on the starboard side and mirrored for the port side.
 */
import * as THREE from 'three/webgpu';
import { TrimCode } from '../kit/codes';
import type { CraftBuilder } from '../kit/craftBuilder';
import { mirrorX, xf } from '../kit/grid';
import { ROOT, type PartId } from '../kit/rig';
import { cylinderZ, pillow, torusZ, tube } from '../kit/shapes';
import type { V3 } from '../kit/spline';
import { B0, HS, PM } from './kraken.layout';

type Group = Parameters<CraftBuilder['add']>[0];

/** Cylinder with its axis along +Y, base at `at`. */
export function cylY(r0: number, r1: number, h: number, segs: number, at: V3, caps = true): THREE.BufferGeometry {
  return xf(cylinderZ(r0, r1, h, segs, caps), { rot: [-Math.PI / 2, 0, 0], pos: at });
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

interface TrussOpts { bays: number; w0: number; w1: number; h0: number; h1: number; chord: number; diag: number }

/** Triangular-section truss between two points: one top chord, two bottom chords, zig-zag diagonals and cross ties. */
function truss(c: CraftBuilder, add: (g: THREE.BufferGeometry, g2: Group, code: number) => void, S: V3, E: V3, o: TrussOpts): void {
  const s0 = new THREE.Vector3(...S);
  const e0 = new THREE.Vector3(...E);
  const len = s0.distanceTo(e0);
  const u = e0.clone().sub(s0).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(u, up).normalize();
  const P = (s: number, a: number, b: number): V3 => {
    const w = lerp(o.w0, o.w1, s);
    const h = lerp(o.h0, o.h1, s);
    const p = s0.clone().addScaledVector(u, len * s).addScaledVector(side, a * w).addScaledVector(up, b * h);
    return [p.x, p.y, p.z];
  };
  const rad = c.seg(6, 5);
  const t = (path: V3[], r: number, code: number): void => add(tube({ path, radius: r, radial: rad, along: 1, capStart: true, capEnd: true }), 'trim', code);
  t([P(0, 0, 1), P(1, 0, 1)], o.chord, TrimCode.TITANIUM);
  t([P(0, -1, -1), P(1, -1, -1)], o.chord, TrimCode.TITANIUM);
  t([P(0, 1, -1), P(1, 1, -1)], o.chord, TrimCode.TITANIUM);
  for (let k = 0; k < o.bays; k++) {
    const a = k / o.bays;
    const b = (k + 1) / o.bays;
    const sd = k % 2 === 0 ? 1 : -1;
    t([P(a, 0, 1), P(b, sd, -1)], o.diag, TrimCode.GUNMETAL);
    t([P(a, sd, -1), P(b, 0, 1)], o.diag, TrimCode.GUNMETAL);
    t([P(b, -1, -1), P(b, 1, -1)], o.diag, TrimCode.GUNMETAL);
  }
}

export function buildGantry(c: CraftBuilder, sx: 1 | -1, part: PartId): void {
  const add = (g: THREE.BufferGeometry, group: Group, p: PartId, code: number): void => {
    c.add(group, sx > 0 ? g : mirrorX(g), { part: p, code });
  };
  const seg = c.seg(12, 9);

  // fixed sleeve on the hull deck: the column telescopes out of it
  add(cylY(0.34, 0.34, 0.06, seg, [HS[0], HS[1] - 0.04, HS[2]]), 'trim', ROOT, TrimCode.TITANIUM);
  add(cylY(0.27, 0.27, 0.3, seg, [HS[0], HS[1] - 0.02, HS[2]]), 'trim', ROOT, TrimCode.HAZARD);
  // column (rides the part): chrome ram + hazard hub collar the arm bolts to
  add(cylY(0.19, 0.19, 0.66, seg, [HS[0], HS[1] + 0.06, HS[2]]), 'trim', part, TrimCode.CHROME);
  add(cylY(0.31, 0.31, 0.3, seg, [HS[0], 1.13, HS[2]]), 'trim', part, TrimCode.HAZARD);
  add(torusZ(0.31, 0.028, 5, seg, { rot: [Math.PI / 2, 0, 0], pos: [HS[0], 1.44, HS[2]] }), 'trim', part, TrimCode.TITANIUM);
  add(cylY(0.17, 0.17, 0.06, seg, [HS[0], 1.46, HS[2]]), 'trim', part, TrimCode.CHROME);

  // truss arm from the hub to the flank block
  const S: V3 = [HS[0], 1.28, HS[2]];
  const E: V3 = [PM[0] + 0.06, 1.28, PM[2]];
  truss(c, (g, grp, code) => add(g, grp, part, code), S, E, { bays: 5, w0: 0.2, w1: 0.13, h0: 0.14, h1: 0.1, chord: 0.05, diag: 0.026 });
  // collars along the arm
  for (const s of [0.3, 0.62]) {
    const x = lerp(S[0], E[0], s);
    const z = lerp(S[2], E[2], s);
    const yaw = Math.atan2(E[0] - S[0], E[2] - S[2]);
    const ring = torusZ(0.2 - s * 0.06, 0.03, 5, seg, { pos: [0, 0, 0] });
    xf(ring, { rot: [0, yaw, 0], pos: [x, 1.28 - 0.01, z] });
    add(ring, 'trim', part, TrimCode.HAZARD);
  }
  // hydraulic ram along the lower flank of the arm (sleeve + rod)
  const a = new THREE.Vector3(...S);
  const e = new THREE.Vector3(...E);
  const u = e.clone().sub(a).normalize();
  const side = new THREE.Vector3().crossVectors(u, new THREE.Vector3(0, 1, 0)).normalize();
  const rp = (s: number): V3 => {
    const p = a.clone().addScaledVector(u, a.distanceTo(e) * s).addScaledVector(side, -0.33).add(new THREE.Vector3(0, -0.2, 0));
    return [p.x, p.y, p.z];
  };
  add(tube({ path: [rp(0.1), rp(0.5)], radius: 0.06, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), 'trim', part, TrimCode.CARBON);
  add(tube({ path: [rp(0.5), rp(0.82)], radius: 0.034, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), 'trim', part, TrimCode.CHROME);
  add(tube({ path: [rp(0.1), [S[0], S[1] - 0.12, S[2]]], radius: 0.03, radial: 6, along: 1, capStart: true, capEnd: true }), 'trim', part, TrimCode.TITANIUM);
  add(tube({ path: [rp(0.82), [E[0], E[1] - 0.12, E[2] - 0.08]], radius: 0.03, radial: 6, along: 1, capStart: true, capEnd: true }), 'trim', part, TrimCode.TITANIUM);

  // hinge block on the nacelle flank (the arm's fork) with a chrome pin
  add(pillow(0.36, 0.34, 0.6, 0.45, 3, { pos: [PM[0] + 0.08, PM[1], PM[2]] }), 'trim', part, TrimCode.HAZARD);
  add(cylY(0.075, 0.075, 0.5, 8, [PM[0] + 0.06, PM[1] - 0.25, PM[2]]), 'trim', part, TrimCode.CHROME);
}

/** Aft brace link: fixed hinge sleeve on the hull deck + the link itself (hub, sleeve, rod, eye). */
export function buildBrace(c: CraftBuilder, sx: 1 | -1, part: PartId, A: V3): void {
  const add = (g: THREE.BufferGeometry, group: Group, p: PartId, code: number): void => {
    c.add(group, sx > 0 ? g : mirrorX(g), { part: p, code });
  };
  const seg = c.seg(10, 8);
  add(cylY(0.3, 0.3, 0.06, seg, [A[0], 0.8, A[2]]), 'trim', ROOT, TrimCode.TITANIUM);
  add(cylY(0.23, 0.23, 0.3, seg, [A[0], 0.84, A[2]]), 'trim', ROOT, TrimCode.HAZARD);
  add(cylY(0.15, 0.15, 0.5, seg, [A[0], 0.98, A[2]]), 'trim', part, TrimCode.CHROME);
  add(cylY(0.25, 0.25, 0.24, seg, [A[0], A[1] - 0.12, A[2]]), 'trim', part, TrimCode.HAZARD);
  const mid: V3 = [lerp(A[0], B0[0], 0.5), A[1], lerp(A[2], B0[2], 0.5)];
  add(tube({ path: [[A[0], A[1], A[2]], mid], radius: 0.075, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), 'trim', part, TrimCode.CARBON);
  add(tube({ path: [mid, [B0[0], B0[1], B0[2]]], radius: 0.045, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), 'trim', part, TrimCode.CHROME);
  add(torusZ(0.1, 0.025, 4, 8, { rot: [Math.PI / 2, 0, 0], pos: [B0[0], B0[1], B0[2]] }), 'trim', part, TrimCode.TITANIUM);
}
