/** Painted steel lattice work shared by the Frostmaw gates and the start gantry. */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../../kit/GeoBuilder';

const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _a = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);

/** A three-sided bar about `t` thick from a to b (world points). */
export function member(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number): void {
  _d.set(bx - ax, by - ay, bz - az);
  const len = _d.length();
  if (len < 1e-4) return;
  _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
  _m.compose(_a.set(ax, ay, az), _q, _one);
  g.cyl(_m, t * 0.66, t * 0.66, len, 3, 'none');
}

/** True on the presets that drop small structural detail. */
export const lite = (quality: string): boolean => quality === 'low' || quality === 'medium';

export type At = (u: number, h: number, a: number) => THREE.Vector3;

/**
 * A box girder from u0 to u1 at height h (its lower chords), `rise` tall and `deep` along the track: four chords, verticals and
 * diagonals on both faces. `at(u, h, a)` places a point in the gate's frame (a along the track, + toward the oncoming boat).
 */
export function girder(chords: GeoBuilder, braces: GeoBuilder, at: At, u0: number, u1: number, h: number, rise: number, deep: number, bays: number): void {
  const m = (g: GeoBuilder, a: THREE.Vector3, b: THREE.Vector3, t: number): void => member(g, a.x, a.y, a.z, b.x, b.y, b.z, t);
  for (const a of [-deep / 2, deep / 2]) {
    m(chords, at(u0, h, a), at(u1, h, a), 0.34);
    m(chords, at(u0, h + rise, a), at(u1, h + rise, a), 0.34);
    for (let i = 0; i <= bays; i++) {
      const u = u0 + ((u1 - u0) * i) / bays;
      m(braces, at(u, h, a), at(u, h + rise, a), 0.2);
      if (i < bays) {
        const v = u0 + ((u1 - u0) * (i + 1)) / bays;
        m(braces, at(u, i % 2 ? h + rise : h, a), at(v, i % 2 ? h : h + rise, a), 0.17);
      }
    }
  }
  for (let i = 0; i <= bays; i += 2) {
    const u = u0 + ((u1 - u0) * i) / bays;
    m(braces, at(u, h + rise, -deep / 2), at(u, h + rise, deep / 2), 0.18);
  }
}

/** A tapering lattice mast from `foot` to height `top`: four legs, ring struts and diagonals, centred on (u, a). */
export function mast(legs: GeoBuilder, braces: GeoBuilder, at: At, u: number, a: number, foot: number, top: number, rb: number, rt: number, bays: number): void {
  const corner = (k: number, t: number): THREE.Vector3 => {
    const r = rb + (rt - rb) * t;
    const sx = k === 0 || k === 3 ? -1 : 1;
    const sz = k < 2 ? -1 : 1;
    return at(u + sx * r, foot + (top - foot) * t, a + sz * r);
  };
  const m = (g: GeoBuilder, p: THREE.Vector3, q: THREE.Vector3, t: number): void => member(g, p.x, p.y, p.z, q.x, q.y, q.z, t);
  for (let k = 0; k < 4; k++) m(legs, corner(k, 0), corner(k, 1), 0.34);
  for (let i = 0; i <= bays; i++) {
    for (let k = 0; k < 4; k++) {
      if (i > 0) m(braces, corner(k, i / bays), corner((k + 1) % 4, i / bays), 0.16);
      if (i < bays) m(braces, corner(k, i / bays), corner((k + 1) % 4, (i + 1) / bays), 0.13);
    }
  }
}
